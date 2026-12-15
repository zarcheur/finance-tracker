"""Calendar and rolling reports in local ledger dates."""
import re
import unicodedata
from difflib import SequenceMatcher
from collections import defaultdict
from datetime import date, timedelta

from flask import jsonify, request
from sqlalchemy import case, func, select, literal_column

from .. import models
from ..ownership import owner_id
from ..extensions import db
from ..models import Movement, Transaction as Tx, Wallet, WalletAssignment as Link
from .api import api, Invalid, month_bounds, month_details


def wallet_history(first, last):
    """Reconstruct closing balances for the current set of active wallets."""
    changes = defaultdict(int)
    active = select(Wallet.id).where(Wallet.archived_at.is_(None))
    for day, opening in db.session.execute(select(Wallet.opening_date, Wallet.opening_centavos)
                                          .where(Wallet.id.in_(active), Wallet.opening_date <= last)):
        changes[max(day, first)] += opening

    def aggregate(day, value, *filters):
        bucket = case((day < first, first), else_=day)
        stmt = select(bucket, func.sum(value)).where(day <= last, *filters).group_by(literal_column("1"))
        for when, delta in db.session.execute(stmt):
            changes[when] += int(delta)

    signed = case((Tx.type == "income", Tx.amount_centavos), else_=-Tx.amount_centavos)
    aggregate(Tx.occurred_on, signed, Tx.id == Link.transaction_id, Link.wallet_id == Wallet.id,
              Wallet.archived_at.is_(None), Link.included_in_opening.is_(False),
              Tx.occurred_on >= Wallet.opening_date)
    debit = case((Movement.target_id.is_(None), Movement.amount_centavos), else_=-Movement.amount_centavos)
    for wallet, value in [(Movement.source_id, debit), (Movement.target_id, Movement.amount_centavos)]:
        aggregate(Movement.occurred_on, value, wallet.in_(active), Movement.deleted_at.is_(None))
    return changes


@api.get("/report")
def report():
    today = models.today()
    first, last = month_bounds(today)
    end = min(today, last)
    span = request.args.get("period", "month")
    if span not in {"7", "30", "month"} or first > end:
        raise Invalid("period", "Choose a current or past period.")
    if span != "month":
        first = date.fromordinal(max(1, end.toordinal() - int(span) + 1))
    days, categories = month_details(first, end)
    prior = date.fromordinal(max(1, first.toordinal() - len(days)))
    previous, old_categories = (month_details(prior, first - timedelta(days=1))
                                if first > date.min else ([], []))
    changes = wallet_history(first, end)
    balance = 0
    for day in days:
        balance += changes[date.fromisoformat(day["date"])]
        day["balance"] = balance
    return jsonify(month=first.isoformat()[:7], daily=days, by_category=categories,
                   previous=dict(by_category=old_categories, start=prior.isoformat(),
                                 expense_centavos=sum(d["expense_centavos"] for d in previous)),
                   income_centavos=sum(d["income_centavos"] for d in days),
                   expense_centavos=sum(d["expense_centavos"] for d in days))


@api.get("/recently-deleted")
def recently_deleted():
    # Read only standalone entries. Payment reversals and fees belong to their parent.
    payment = models.Payment
    def standalone(column, ref):
        return ~column.in_(select(ref).where(ref.is_not(None)))

    table = Tx.__table__.c
    rows = select(table.id, table.description, table.occurred_on, table.amount_centavos,
                  table.deleted_at).where(table.owner_id == owner_id(), table.deleted_at.is_not(None),
                  standalone(table.id, payment.expense_id), standalone(table.id, Movement.fee_id))
    moves = select(Movement.id, Movement.description, Movement.occurred_on, Movement.amount_centavos,
                   Movement.deleted_at).where(Movement.deleted_at.is_not(None),
                   standalone(Movement.id, payment.principal_id))
    items = []
    for kind, stmt, stamp in [("transactions", rows, table.deleted_at), ("movements", moves, Movement.deleted_at)]:
        for row in db.session.execute(stmt.order_by(stamp.desc()).limit(100)):
            items.append(dict(kind=kind, id=row.id, description=row.description,
                              occurred_on=row.occurred_on.isoformat(), amount_centavos=row.amount_centavos,
                              deleted=row.deleted_at.isoformat()))
    return jsonify(items=sorted(items, key=lambda r: r["deleted"], reverse=True)[:100])


def normalized_description(value):
    text = unicodedata.normalize("NFKC", str(value)[:200]).casefold()
    return " ".join(re.findall(r"[^\W_]+", text))


def similar(left, right):
    a, category = left
    b, other = right
    if a == b:
        return True
    return (category == other and min(len(a), len(b)) >= 8
            and re.findall(r"\d+", a) == re.findall(r"\d+", b)
            and SequenceMatcher(None, a, b).ratio() >= 0.88)


@api.post("/duplicates")
def duplicates():
    """Return a warning only. Repeated genuine purchases can still be saved."""
    from .api import body, iso_day

    items = body({"items"}).get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 10:
        raise Invalid("items", "Check 1 to 10 entries.")
    seen = defaultdict(list)
    for item in items:
        if not isinstance(item, dict):
            raise Invalid("items", "Invalid entry.")
        day = iso_day(item.get("occurred_on"), "date")
        value = item.get("amount_centavos")
        ids = [item.get(k) for k in ("wallet_id", "source_id", "target_id")]
        if (type(value) is not int or not 0 < value <= 1_000_000_000 or
                any(i is not None and (type(i) is not int or not 0 < i <= 2147483647) for i in ids)):
            raise Invalid("items", "Check amount and wallet.")
        wallet, source, target = ids
        if source:
            identity = (day, value, source, target)
            query = select(Movement.id).where(
                Movement.deleted_at.is_(None), Movement.source_id == source,
                Movement.target_id == target, Movement.amount_centavos == value, Movement.occurred_on == day)
            if identity in seen or db.session.scalar(query.limit(1)) is not None:
                return jsonify(duplicate=True)
            seen[identity].append(None)
            continue
        kind = str(item.get("type"))
        identity = (day, value, wallet, kind)
        candidate = normalized_description(item.get("description")), item.get("category")
        query = select(Tx.description, Tx.category).outerjoin(Link, Link.transaction_id == Tx.id).where(
            Tx.type == kind, Tx.amount_centavos == value, Tx.occurred_on == day, Link.wallet_id == wallet)
        if (any(similar(candidate, previous) for previous in seen[identity])
                or any(similar(candidate, (normalized_description(text), category))
                       for text, category in db.session.execute(query))):
            return jsonify(duplicate=True)
        seen[identity].append(candidate)
    return jsonify(duplicate=False)
