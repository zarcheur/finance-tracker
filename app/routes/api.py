import csv
import hashlib
import json
import re
from calendar import monthrange
from dataclasses import asdict
from datetime import UTC, date, timedelta
from io import StringIO
from typing import Any

from flask import Blueprint, Response, abort, jsonify, request
from sqlalchemy.exc import IntegrityError
from sqlalchemy import case, func, select, update

from .. import models
from ..categories import CATEGORIES
from ..extensions import db
from ..models import SyncReceipt, Transaction as Tx
from ..security import csrf_token, error
from ..offline import unseal
from ..money import MAX_CENTAVOS, to_pesos
from ..parser import parse_text
from ..parser.wallet import recognize

api = Blueprint("api", __name__, url_prefix="/api")
EDITABLE = {"amount_centavos", "type", "category", "occurred_on", "description"}
WALLET = {"wallet_id", "included_in_opening"}
OPTIONAL = {"raw_text", "confidence"} | WALLET
KINDS = ("income", "expense")


class Invalid(Exception):
    def __init__(self, field: str, message: str) -> None:
        self.field = field
        self.message = message


@api.errorhandler(Invalid)
def validation_error(exc: Invalid) -> tuple[Response, int]:
    return jsonify(error={"code": "validation_error", "message": "Check the submitted fields.",
                          "fields": {exc.field: exc.message}}), 422


def body(allowed: set[str]) -> dict[str, Any]:
    if not request.is_json:
        abort(400)
    return checked(request.get_json(), allowed)


def checked(data, allowed):
    if not isinstance(data, dict) or not data or data.keys() - allowed:
        raise Invalid("body", "Expected an object with supported fields.")
    return data


def clean(value: Any, field: str, limit: int) -> str:
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= limit:
        raise Invalid(field, f"Enter 1 to {limit} characters.")
    if "\x00" in value or re.search(r"[\ud800-\udfff]", value):
        raise Invalid(field, "Invalid text.")
    return value.strip()


def iso_day(value: Any, field: str) -> date:
    if isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    raise Invalid(field, "Expected a valid ISO calendar date.")


def check_kind(kind: Any, category: Any, prefix: str = "") -> None:
    if kind is not None and kind not in KINDS:
        raise Invalid(prefix + "type", "Choose income or expense.")
    if category is not None:
        if not isinstance(category, str) or category not in CATEGORIES:
            raise Invalid(prefix + "category", "Choose an existing category.")
        if kind and CATEGORIES[category].kind not in ("both", kind):
            raise Invalid(prefix + "category", "Category does not match type.")


def validated(data: Any, prefix: str = "") -> dict[str, Any]:
    if not isinstance(data, dict) or data.keys() - EDITABLE - OPTIONAL:
        raise Invalid(prefix + "item", "Expected a transaction with supported fields.")
    for key in sorted(EDITABLE):
        if data.get(key) is None:
            raise Invalid(prefix + key, "Required.")
    values = data.copy()
    cents = values["amount_centavos"]
    if type(cents) is not int or not 1 <= cents <= MAX_CENTAVOS:
        raise Invalid(prefix + "amount_centavos", "Expected 1 to 1000000000 integer centavos.")
    check_kind(values["type"], values["category"], prefix)
    day = iso_day(values["occurred_on"], prefix + "occurred_on")
    if day > models.today():
        raise Invalid(prefix + "occurred_on", "Future dates are not allowed.")
    values["occurred_on"] = day
    values["description"] = clean(values["description"], prefix + "description", 200)
    if values.get("raw_text") is not None:
        values["raw_text"] = clean(values["raw_text"], prefix + "raw_text", 500)
    score = values.get("confidence")
    if score is not None and (type(score) not in (int, float) or not 0 <= score <= 1):
        raise Invalid(prefix + "confidence", "Expected a number between 0 and 1.")
    return values


def serialize(row: Tx) -> dict[str, Any]:
    # SQLite drops the timezone when loading UTC timestamps.
    created = row.created_at.replace(tzinfo=UTC) if row.created_at.tzinfo is None else row.created_at
    return dict(id=row.id, occurred_on=row.occurred_on.isoformat(), type=row.type,
                amount_centavos=row.amount_centavos, category=row.category,
                description=row.description, created_at=created.astimezone(UTC).isoformat())


@api.post("/parse")
def parse() -> Response:
    data = body({"text", "default_date"})
    text = data.get("text")
    today = models.today()
    default = iso_day(data["default_date"], "default_date") if "default_date" in data else today
    if default > today:
        raise Invalid("default_date", "Future dates are not allowed.")
    if isinstance(text, str) and len(text) > 500:
        return jsonify(items=[], issues=[dict(code="text_too_long", segment="",
                                              message="Use at most 500 characters.")])
    from .wallet import wallets, profiles
    text = clean(text, "text", 500)
    from .payables import parse_command
    rows, prefs = wallets(), profiles()
    command = parse_command(text, rows, prefs)
    if command:
        return jsonify(items=[], issues=[], payable=command)
    pick, move = recognize(text, today, default, rows, prefs)
    if move:
        return jsonify(items=[], issues=[], transfer=move)
    result = asdict(parse_text(text, today, default))
    for item in result["items"]:
        item["occurred_on"] = item["occurred_on"].isoformat()
        if wallet_id := pick(item["segment"]):
            item["wallet_id"] = wallet_id
    return jsonify(result)


@api.get("/sync-session")
def sync_session() -> Response:
    if "X-Ledger-Scope" not in request.headers:
        return error(403, "scope", "Reopen the tracker for this account.")
    return jsonify(csrf_token=csrf_token())


@api.post("/sync/<kind>")
def sync_envelope(kind):
    if kind not in ("transactions", "movements"):
        abort(404)
    if "X-Ledger-Scope" not in request.headers:
        return error(403, "scope", "Account changed.")
    # Allow for base64 overhead only on the sealed endpoint.
    request.max_content_length = 24 * 1024
    try:
        data = unseal(request.get_json(), kind)
    except ValueError:
        raise Invalid("entry", "Unable to verify this offline entry.")
    if kind == "transactions":
        return create_items(checked(data, {"items"}).get("items"))
    from .wallet import save_move
    if not isinstance(data, dict):
        raise Invalid("entry", "Expected a transfer.")
    return save_move(sealed=data)


def replay(receipt: SyncReceipt, digest: str) -> tuple[Response, int]:
    if receipt.digest != digest:
        raise Invalid("Idempotency-Key", "This request ID already belongs to another entry.")
    # A delayed retry must never restore a subsequently deleted transaction.
    rows = db.session.scalars(select(Tx).where(Tx.id.in_(receipt.transaction_ids)).order_by(Tx.id))
    return jsonify(items=[serialize(row) for row in rows]), 200


@api.post("/transactions")
def create() -> tuple[Response, int]:
    return create_items(body({"items"}).get("items"))


def create_items(items):
    if not isinstance(items, list) or not 1 <= len(items) <= 10:
        raise Invalid("items", "Submit 1 to 10 transactions.")
    from .wallet import assign
    values = [validated(item, f"items.{i}.") for i, item in enumerate(items)]
    rows = [Tx(**{k: v for k, v in item.items() if k not in WALLET}) for item in values]
    key = request.headers.get("Idempotency-Key")
    receipt = None
    if key is not None:
        if not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", key):
            raise Invalid("Idempotency-Key", "Expected a UUID.")
        digest = hashlib.sha256(json.dumps(items, sort_keys=True).encode()).hexdigest()
        receipt = SyncReceipt(key=key, digest=digest, transaction_ids=[])
        db.session.add(receipt)
        try:
            db.session.flush()
        except IntegrityError:
            db.session.rollback()
            existing_receipt = db.session.scalar(select(SyncReceipt).where(SyncReceipt.key == key))
            if existing_receipt is None:
                raise
            return replay(existing_receipt, digest)
    db.session.add_all(rows)
    db.session.flush()
    for row, item in zip(rows, values):
        if item.keys() & WALLET:
            assign(row, item.get("wallet_id"), item.get("included_in_opening", False))
    if receipt is not None:
        receipt.transaction_ids = [row.id for row in rows]
    result = [serialize(row) for row in rows]
    db.session.commit()
    return jsonify(items=result), 201


def month_bounds(today: date) -> tuple[date, date]:
    month = request.args.get("month", today.isoformat()[:7])
    first = iso_day(month + "-01", "month")
    return first, first.replace(day=monthrange(first.year, first.month)[1])


def page_value(key: str, default: int, low: int, high: int) -> int:
    raw = request.args.get(key, str(default))
    if not re.fullmatch(r"[0-9]{1,10}", raw) or not low <= int(raw) <= high:
        raise Invalid(key, f"Expected an integer from {low} to {high}.")
    return int(raw)


@api.get("/transactions")
def transactions() -> Response:
    kind, category = request.args.get("type"), request.args.get("category")
    combined = request.args.get("include_moves") == "1"
    only_moves = combined and kind in ("transfer", "adjustment")
    if not only_moves:
        check_kind(kind, None)
    check_kind(None, category)
    limit = page_value("limit", 50, 1, 200)
    offset = page_value("offset", 0, 0, 2_147_483_647)
    lower = page_value("min_centavos", 0, 0, MAX_CENTAVOS)
    upper = page_value("max_centavos", MAX_CENTAVOS, 0, MAX_CENTAVOS)
    if lower > upper:
        raise Invalid("max_centavos", "Maximum must be at least the minimum.")
    bounds = (lower, upper) if "min_centavos" in request.args or "max_centavos" in request.args else None
    filters = [Tx.amount_centavos.between(*bounds)] if bounds else []
    link = models.WalletAssignment
    wid = request.args.get("wallet")
    if wid == "unassigned":
        filters.append(~Tx.id.in_(select(link.transaction_id)))
    elif wid:
        wallet_id = page_value("wallet", 0, 1, 2147483647)
        filters.append(Tx.id.in_(select(link.transaction_id).where(link.wallet_id == wallet_id)))
    if request.args.get("month") != "all":
        filters.append(Tx.occurred_on.between(*month_bounds(models.today())))
    if "from" in request.args or "to" in request.args:
        filters.append(Tx.occurred_on.between(iso_day(request.args.get("from"), "from"),
                                              iso_day(request.args.get("to"), "to")))
    if "day" in request.args:
        filters.append(Tx.occurred_on == iso_day(request.args["day"], "day"))
    if kind:
        filters.append(Tx.type == kind)
    if category:
        filters.append(Tx.category == category)
    if request.args.get("q", "").strip():
        term = clean(request.args["q"], "q", 200)
        filters.append(Tx.description.icontains(term, autoescape=True))
    sums = [func.sum(case((Tx.type == name, Tx.amount_centavos), else_=0)) for name in KINDS]
    total, income, expense = db.session.execute(
        select(func.count(Tx.id), *sums).where(*filters)
    ).one()
    if combined:
        from .wallet import history
        return history(filters, total, income, expense, limit, offset, serialize, bounds)
    query = select(Tx).where(*filters).order_by(Tx.occurred_on.desc(), Tx.id.desc())
    if request.args.get("sort") == "largest":
        query = query.order_by(None).order_by(Tx.amount_centavos.desc(), Tx.id.desc())
    rows = db.session.scalars(query.limit(limit).offset(offset))
    return jsonify(items=[serialize(row) for row in rows], total=total, limit=limit, offset=offset,
                   sum_income_centavos=income or 0, sum_expense_centavos=expense or 0)


def existing(row_id: int) -> Tx:
    if row_id > 2_147_483_647:
        abort(404)
    row = db.session.scalar(select(Tx).where(Tx.id == row_id).with_for_update())
    if row is None:
        abort(404)
    if db.session.scalar(select(models.Payment.id).where(models.Payment.expense_id == row_id)):
        raise Invalid("payment", "Reverse this payment in Payables.")
    if db.session.scalar(select(models.Movement.id).where(models.Movement.fee_id == row_id)):
        raise Invalid("fee", "Edit this fee through its transfer.")
    return row


@api.patch("/transactions/<int:row_id>")
def edit(row_id: int) -> Response:
    row = existing(row_id)
    from .wallet import assign
    changes = body(EDITABLE | WALLET)
    current = serialize(row)
    values = validated({key: current[key] for key in EDITABLE} | changes)
    if changes.keys() & WALLET:
        link = db.session.get(models.WalletAssignment, row.id)
        assign(row, changes.get("wallet_id", link.wallet_id if link else None),
               changes.get("included_in_opening", False))
    for key in changes.keys() - WALLET:
        setattr(row, key, values[key])
    result = serialize(row)
    db.session.commit()
    return jsonify(result)


@api.delete("/transactions/<int:row_id>")
def delete(row_id: int) -> Response:
    row = existing(row_id)
    row.deleted_at = models.utc_now()
    db.session.commit()
    return jsonify(id=row_id, deleted=True)


@api.post("/transactions/<int:row_id>/restore")
def restore(row_id: int) -> Response:
    if row_id > 2_147_483_647:
        abort(404)
    # A conditional update restores a row without exposing deleted records to reads.
    stmt = update(Tx).where(Tx.id == row_id, Tx.deleted_at.is_not(None)).values(deleted_at=None)
    if db.session.scalar(stmt.returning(Tx.id)) is None:
        abort(404)
    result = serialize(existing(row_id))
    db.session.commit()
    return jsonify(result)


def totals(income: int = 0, expense: int = 0) -> dict[str, int]:
    return dict(income_centavos=income, expense_centavos=expense)


def month_details(first: date, end: date) -> tuple[list[dict], list[dict]]:
    days = {date.fromordinal(n).isoformat(): totals() for n in range(first.toordinal(), end.toordinal() + 1)}
    categories: dict[str, int] = {}
    stmt = (select(Tx.occurred_on, Tx.type, Tx.category, func.sum(Tx.amount_centavos))
            .where(Tx.occurred_on.between(first, end))
            .group_by(Tx.occurred_on, Tx.type, Tx.category))
    for day, kind, category, amount in db.session.execute(stmt):
        days[day.isoformat()][kind + "_centavos"] += amount
        if kind == "expense":
            categories[category] = categories.get(category, 0) + amount
    daily = [dict(date=day, **numbers) for day, numbers in days.items()]
    ranked = sorted(categories, key=lambda key: (-categories[key], key))
    return daily, [dict(category=key, expense_centavos=categories[key]) for key in ranked]


@api.get("/summary")
def summary() -> Response:
    today = models.today()
    first, last = month_bounds(today)
    end = today if first <= today <= last else last
    daily, categories = month_details(first, end)
    income = sum(day["income_centavos"] for day in daily)
    expense = sum(day["expense_centavos"] for day in daily)
    prior_days, prior_categories = [], []
    if first > date.min:
        last_day = first - timedelta(days=1)
        prior_days, prior_categories = month_details(last_day.replace(day=1), last_day)
    previous = dict(
        income_centavos=sum(day["income_centavos"] for day in prior_days),
        expense_centavos=sum(day["expense_centavos"] for day in prior_days),
        by_category=prior_categories,
    )
    signed = case((Tx.type == "income", Tx.amount_centavos), else_=-Tx.amount_centavos)
    balance = db.session.scalar(select(func.sum(signed)).select_from(Tx)) or 0
    return jsonify(month=first.isoformat()[:7], balance_centavos=balance,
                   **totals(income, expense), net_centavos=income - expense,
                   previous=previous, by_category=categories, daily=daily,
                   recent_days=(prior_days + daily)[-14:])


@api.get("/export.csv")
def export_csv() -> Response:
    query = select(Tx).order_by(Tx.occurred_on.desc(), Tx.id.desc())
    if "month" in request.args:
        query = query.where(Tx.occurred_on.between(*month_bounds(models.today())))
    output = StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["date", "type", "amount", "category", "description"])
    for row in db.session.scalars(query):
        description = row.description
        if description.startswith(("=", "+", "-", "@")):
            description = "'" + description
        writer.writerow([row.occurred_on.isoformat(), row.type, to_pesos(row.amount_centavos),
                         row.category, description])
    return Response(output.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="transactions.csv"'})


def activity(first: date, last: date) -> dict[date, dict[str, int]]:
    sums = [func.sum(case((Tx.type == kind, Tx.amount_centavos), else_=0)) for kind in KINDS]
    stmt = (select(Tx.occurred_on, *sums).where(Tx.occurred_on.between(first, last))
            .group_by(Tx.occurred_on).order_by(Tx.occurred_on))
    return {day: totals(income, expense) for day, income, expense in db.session.execute(stmt)}


@api.get("/daily")
def daily() -> Response:
    first = iso_day(request.args.get("from"), "from")
    last = iso_day(request.args.get("to"), "to")
    if not 0 <= (last - first).days <= 400:
        raise Invalid("to", "Choose an end date from 0 to 400 days after the start.")
    return jsonify(items=[dict(date=day.isoformat(), **values)
                          for day, values in activity(first, last).items()])


@api.get("/trend")
def trend() -> Response:
    first, last = month_bounds(models.today())
    count = page_value("months", 6, 1, 12)
    months = [first]
    while len(months) < count:
        if months[-1] == date.min:
            raise Invalid("months", "The range must start in year 1 or later.")
        months.append((months[-1] - timedelta(days=1)).replace(day=1))
    series = {month: totals() for month in reversed(months)}
    for day, values in activity(months[-1], last).items():
        bucket = series[day.replace(day=1)]
        for key, value in values.items():
            bucket[key] += value
    return jsonify(items=[dict(month=month.isoformat()[:7], **values)
                          for month, values in series.items()])
