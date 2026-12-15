"""Wallet operations. All writes share the transaction and CSRF protection of the API."""
import hashlib
import json
import re
from datetime import date, timedelta

from flask import abort, jsonify, request
from sqlalchemy import case, func, select, update
from sqlalchemy.exc import IntegrityError

from .. import models
from ..extensions import db
from ..models import Movement, Transaction as Tx, Wallet, WalletAssignment as Link, WalletProfile
from ..money import MAX_CENTAVOS
from ..wallets import balance_for, balances_for
from .api import api, body, checked, clean, Invalid, iso_day, month_bounds

KINDS = ("cash", "bank", "e-wallet", "transit", "shopping", "savings", "prepaid", "other")
COLORS = ("food", "transportation", "salary", "shopping", "health", "education", "general", "bills")
FIELDS = {"name", "kind", "icon", "color", "opening_centavos", "opening_date",
          "maintaining_centavos", "low_balance_centavos", "classification", "aliases",
          "default", "archived"}


def cents(value, key, minimum=0):
    if type(value) is not int or not minimum <= value <= MAX_CENTAVOS:
        raise Invalid(key, "Check the amount. The maximum is ₱10,000,000.")
    return value


def active(wallet_id):
    if type(wallet_id) is int and 0 < wallet_id <= 2147483647:
        wallet = db.session.scalar(select(Wallet).where(Wallet.id == wallet_id).with_for_update())
        if wallet and not wallet.archived_at:
            return wallet
    raise Invalid("wallet_id", "Choose an active wallet. Restore archived wallets before retrying.")


def assign(tx, wallet_id, included=False):
    if type(included) is not bool:
        raise Invalid("included_in_opening", "Expected a checkbox value.")
    link = db.session.get(Link, tx.id)
    if wallet_id is None:
        if link:
            db.session.delete(link)
        return
    if not link or link.wallet_id != wallet_id or type(wallet_id) is not int:
        active(wallet_id)
    if not link:
        link = Link(transaction_id=tx.id)
        db.session.add(link)
    link.wallet_id = wallet_id
    link.included_in_opening = included


def profiles():
    return {p.wallet_id: p for p in db.session.scalars(select(WalletProfile))}


def wallets(lock=False):
    query = select(Wallet).order_by(Wallet.id)
    return db.session.scalars(query.with_for_update() if lock else query).all()


@api.get("/wallets")
def overview():
    first, last = month_bounds(models.today())
    prior = first - timedelta(days=1) if first > date.min else first
    # Transfers and corrections are not income or spending. Transfer fees are expenses.
    signed = case((Tx.type == "income", Tx.amount_centavos), else_=-Tx.amount_centavos)
    today_net = dict(db.session.execute(
        select(Link.wallet_id, func.sum(signed)).join(Tx, Tx.id == Link.transaction_id)
        .where(Tx.occurred_on == models.today()).group_by(Link.wallet_id)
    ).all())
    spending = {}
    period = (Tx.occurred_on >= first).label("this_month")
    query = (select(Link.wallet_id, period, func.sum(Tx.amount_centavos),
                    func.count(Tx.id)).join(Tx, Tx.id == Link.transaction_id)
             .where(Tx.type == "expense", Tx.occurred_on.between(prior.replace(day=1), last))
             .group_by(Link.wallet_id, period))
    for wid, current, spent, count in db.session.execute(query):
        spending[wid, current] = (spent, count)
    fees = db.session.scalar(select(func.sum(Tx.amount_centavos)).join(
        Movement, Movement.fee_id == Tx.id).where(Tx.occurred_on.between(first, last))) or 0
    items = []
    prefs = profiles()
    totals = dict(total=0, available=0, reserved=0, restricted=0, savings=0)
    rows = wallets()
    balances = balances_for(rows, prefs)
    for w in rows:
        p = prefs.get(w.id)
        b = balances[w.id]
        group = "savings" if b.savings else "restricted" if b.restricted else "liquid"
        if not w.archived_at:
            totals["total"] += b.current
            if group == "liquid":
                totals["available"] += b.available
                totals["reserved"] += b.reserved
            else:
                totals[group] += b.current
        spent, count = spending.get((w.id, True), (0, 0))
        items.append(dict(id=w.id, name=w.name, kind=w.kind, icon=w.icon, color=w.color,
                          classification=group, archived=bool(w.archived_at),
                          aliases=p.aliases if p else [], default=bool(p and p.default_slot),
                          opening_centavos=w.opening_centavos, opening_date=w.opening_date.isoformat(),
                          maintaining_centavos=w.maintaining_centavos,
                          low_balance_centavos=w.low_balance_centavos,
                          today_net=today_net.get(w.id, 0), current=b.current, allocated=b.allocated, available=b.available, spent=spent, payments=count,
                          previous=spending.get((w.id, False), (0, 0))[0]))
    unassigned = db.session.scalar(select(func.count(Tx.id)).where(~Tx.id.in_(select(Link.transaction_id))))
    return jsonify(items=items, totals=totals, unassigned=unassigned, fees=fees,
                   allocated=sum(b.allocated for b in balances.values()))


@api.post("/wallets")
@api.patch("/wallets/<int:wid>")
def save_wallet(wid=None):
    data = body(FIELDS)
    rows = wallets(lock=True)
    prefs = profiles()
    if wid is None:
        w = Wallet(kind="cash", color="salary", icon="💵", opening_date=models.today(),
                   opening_centavos=0, maintaining_centavos=0)
    else:
        w = next((row for row in rows if row.id == wid), None)
        if not w:
            abort(404)
    p = prefs.get(wid) or WalletProfile(aliases=[], restricted=False)
    for key in ("archived", "default"):
        if key in data and type(data[key]) is not bool:
            raise Invalid(key, "Expected a checkbox value.")
    name = clean(data.get("name", w.name), "name", 80)
    aliases = data.get("aliases", p.aliases)
    if not isinstance(aliases, list) or len(aliases) > 20:
        raise Invalid("aliases", "Enter up to 20 aliases.")
    aliases = [clean(a, "aliases", 80) for a in aliases]
    names = {a.casefold() for a in [name, *aliases]}
    for other in rows:
        if other.id == wid:
            continue
        labels = [other.name] + (prefs[other.id].aliases if other.id in prefs else [])
        if any(label.casefold() in names for label in labels):
            raise Invalid("name", "That wallet name or alias is already in use.")
    w.name, p.aliases = name, aliases
    w.kind = data.get("kind", w.kind)
    w.color = data.get("color", w.color)
    w.icon = clean(data.get("icon", w.icon), "icon", 10)
    if w.kind not in KINDS or w.color not in COLORS:
        raise Invalid("kind", "Choose a valid type and color.")
    group = data.get("classification")
    if "classification" not in data:
        if wid is None:
            group = ("restricted" if w.kind in ("transit", "shopping", "prepaid")
                     else "savings" if w.kind == "savings" else "liquid")
        else:
            group = "savings" if w.is_savings else "restricted" if p.restricted else "liquid"
    if group not in ("savings", "restricted", "liquid"):
        raise Invalid("classification", "Choose how to count this wallet.")
    w.is_savings, p.restricted = group == "savings", group == "restricted"
    for key in ("opening_centavos", "maintaining_centavos", "low_balance_centavos"):
        if key in data:
            value = data[key]
            setattr(w, key, None if key == "low_balance_centavos" and value is None else cents(value, key))
    if "opening_date" in data:
        day = iso_day(data["opening_date"], "opening_date")
        if day > models.today():
            raise Invalid("opening_date", "Choose today or earlier.")
        if wid and day > w.opening_date and db.session.scalar(select(Movement.id).where(
                (Movement.source_id == wid) | (Movement.target_id == wid), Movement.occurred_on < day)):
            raise Invalid("opening_date", "Keep the opening date before or on your first movement.")
        if wid and db.session.scalar(select(models.Payment.id).where(
                models.Payment.wallet_id == wid, models.Payment.occurred_on < day)):
            raise Invalid("opening_date", "Keep the opening date on or before the first payment.")
        w.opening_date = day
    if "archived" in data:
        w.archived_at = models.utc_now() if data["archived"] else None
    if wid and db.session.scalar(select(models.Allocation.wallet_id).where(models.Allocation.wallet_id == wid)):
        if w.archived_at or group != "liquid":
            raise Invalid("wallet", "Release this wallet’s allocations in Payables first.")
        balance = balance_for(w)
        if balance.current < balance.maintaining + balance.allocated:
            raise Invalid("wallet", "Keep enough funds for this wallet’s allocations.")
    db.session.add(w)
    db.session.flush()
    p.wallet_id = w.id
    prefs[w.id] = p
    db.session.add(p)
    if w.archived_at or group != "liquid":
        if data.get("default"):
            raise Invalid("default", "Choose an active liquid wallet as default.")
        p.default_slot = None
    elif data.get("default"):
        for pref in prefs.values():
            pref.default_slot = None
        db.session.flush()
        p.default_slot = 1
    if not any(pref.default_slot for pref in prefs.values()):
        db.session.flush()
        for row in rows or [w]:
            pref = prefs.get(row.id)
            if not row.archived_at and not row.is_savings and pref and not pref.restricted:
                pref.default_slot = 1
                break
        else:
            if not w.archived_at and group == "liquid":
                p.default_slot = 1
    db.session.commit()
    return jsonify(id=w.id), 200 if wid else 201


@api.post("/wallets/assign")
def bulk_assign():
    data = body({"wallet_id", "ids", "included_in_opening"})
    wid = active(data.get("wallet_id")).id
    ids = data.get("ids")
    if not isinstance(ids, list) or not 1 <= len(ids) <= 200 or any(
            type(i) is not int or not 0 < i <= 2147483647 for i in ids):
        raise Invalid("ids", "Select up to 200 entries.")
    rows = db.session.scalars(select(Tx).where(Tx.id.in_(ids)).order_by(Tx.id).with_for_update()).all()
    if len(rows) != len(set(ids)) or db.session.scalar(select(Link.transaction_id).where(
            Link.transaction_id.in_(ids))):
        raise Invalid("ids", "Selection changed. Refresh and choose unassigned entries.")
    included = data.get("included_in_opening", True)
    if type(included) is not bool:
        raise Invalid("included_in_opening", "Expected a checkbox value.")
    db.session.add_all(Link(transaction_id=row.id, wallet_id=wid, included_in_opening=included)
                       for row in rows)
    db.session.commit()
    return jsonify(count=len(rows))


def movement_data(move):
    fee = db.session.get(Tx, move.fee_id) if move.fee_id else None
    return dict(id=move.id, source_id=move.source_id, target_id=move.target_id,
                type="transfer" if move.target_id else "adjustment",
                occurred_on=move.occurred_on.isoformat(), description=move.description,
                amount_centavos=move.amount_centavos, fee_centavos=fee.amount_centavos if fee else 0)


def movement(mid, deleted=False):
    if mid > 2147483647:
        abort(404)
    move = db.session.scalar(select(Movement).where(Movement.id == mid).with_for_update())
    if not move or bool(move.deleted_at) != deleted:
        abort(404)
    if db.session.scalar(select(models.Payment.id).where(models.Payment.principal_id == mid)):
        raise Invalid("payment", "Reverse this payment in Payables.")
    return move


def retry(key, digest):
    prior = db.session.scalar(select(Movement).where(Movement.request_key == key))
    if prior:
        if prior.digest != digest:
            raise Invalid("key", "This request ID is already in use.")
        return jsonify(items=[] if prior.deleted_at else [movement_data(prior)]), 200


@api.post("/movements")
@api.patch("/movements/<int:mid>")
def save_move(mid=None, *, sealed=None):
    fields = {"source_id", "target_id", "occurred_on", "amount_centavos", "fee_centavos",
                 "description", "actual_centavos", "recorded_centavos"}
    data = body(fields) if sealed is None else checked(sealed, fields)
    key = request.headers.get("Idempotency-Key") if mid is None else None
    digest = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    if key is not None:
        if not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", key):
            raise Invalid("key", "Expected a UUID.")
        replay = retry(key, digest)
        if replay:
            return replay
    move = movement(mid) if mid is not None else Movement(request_key=key, digest=digest)
    # Consistent lock order for opposing transfers and concurrent reconciliations.
    source, target = data.get("source_id"), data.get("target_id")
    if type(source) is not int or (target is not None and type(target) is not int):
        raise Invalid("wallet", "Select the wallets.")
    accounts = {i: active(i) for i in sorted([source] if target is None else [source, target])}
    if target == source:
        raise Invalid("target", "Choose two different wallets.")
    if mid is not None and (not target or not move.target_id):
        raise Invalid("target", "Undo the correction and reconcile again.")
    day = iso_day(data.get("occurred_on"), "occurred_on")
    if day > models.today() or any(w.opening_date > day for w in accounts.values()):
        raise Invalid("date", "Choose a date from the wallets’ opening dates through today.")
    if target is None:
        if day != models.today() or "amount_centavos" in data or "fee_centavos" in data:
            raise Invalid("date", "Reconcile today’s balance without a fee.")
        current = balance_for(accounts[source]).current
        if current != data.get("recorded_centavos"):
            raise Invalid("recorded", "Balance changed. Refresh before reconciling.")
        value = cents(data.get("actual_centavos"), "actual") - current
        if not value:
            raise Invalid("actual", "Balances already match.")
        fee = 0
    else:
        value = cents(data.get("amount_centavos"), "amount", 1)
        fee = cents(data.get("fee_centavos", 0), "fee")
    move.source_id, move.target_id = source, target
    move.occurred_on, move.amount_centavos = day, value
    move.description = clean(data.get("description", "Transfer" if target else None), "reason", 200)
    if fee:
        row = db.session.get(Tx, move.fee_id) if move.fee_id else Tx(type="expense", category="general")
        row.amount_centavos, row.occurred_on = fee, day
        row.description = ("Transfer fee · " + accounts[source].name + " → " + accounts[target].name)
        db.session.add(row)
        db.session.flush()
        assign(row, source)
        move.fee_id = row.id
    elif move.fee_id:
        # Remove the generated component on edit. Never leave a restorable orphan fee.
        old_fee = db.session.get(Tx, move.fee_id)
        move.fee_id = None
        db.session.delete(db.session.get(Link, old_fee.id))
        db.session.flush()
        db.session.delete(old_fee)
    db.session.add(move)
    try:
        db.session.flush()
        result = movement_data(move)
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        replay = retry(key, digest) if key else None
        if replay:
            return replay
        raise
    return jsonify(items=[result]), 200 if mid is not None else 201


@api.delete("/movements/<int:mid>")
@api.post("/movements/<int:mid>/restore")
def toggle_move(mid):
    restoring = request.method == "POST"
    move = movement(mid, restoring)
    move.deleted_at = None if restoring else models.utc_now()
    if move.fee_id:
        db.session.execute(update(Tx).where(Tx.id == move.fee_id).values(deleted_at=move.deleted_at))
    db.session.commit()
    return jsonify(id=mid, deleted=not restoring)


def history(filters, total, income, expense, limit, offset, serialize, bounds):
    """Page the combined timeline in SQL, keeping the original cash-flow sums."""
    kind = request.args.get("type")
    wid = request.args.get("wallet")
    moves = [Movement.deleted_at.is_(None)]
    if bounds:
        moves.append(func.abs(Movement.amount_centavos).between(*bounds))
    if kind in ("expense", "income") or request.args.get("category") or wid == "unassigned":
        moves.append(False)
    elif kind == "transfer":
        moves.append(Movement.target_id.is_not(None))
    elif kind == "adjustment":
        moves.append(Movement.target_id.is_(None))
        moves.append(~Movement.id.in_(select(models.Payment.principal_id).where(
            models.Payment.principal_id.is_not(None))))
    if request.args.get("month") != "all":
        moves.append(Movement.occurred_on.between(*month_bounds(models.today())))
    if "from" in request.args:
        moves.append(Movement.occurred_on.between(iso_day(request.args["from"], "from"),
                                                   iso_day(request.args["to"], "to")))
    if "day" in request.args:
        moves.append(Movement.occurred_on == iso_day(request.args["day"], "day"))
    if wid and wid != "unassigned":
        moves.append((Movement.source_id == int(wid)) | (Movement.target_id == int(wid)))
    if request.args.get("q", "").strip():
        moves.append(Movement.description.icontains(request.args["q"].strip(), autoescape=True))
    total += db.session.scalar(select(func.count(Movement.id)).where(*moves))
    timeline = select(Tx.id, db.literal(False).label("move"), Tx.occurred_on, Tx.created_at).where(
        *filters, Tx.deleted_at.is_(None)).union_all(select(
            Movement.id, db.literal(True), Movement.occurred_on, Movement.created_at).where(*moves)
        ).subquery()
    c = timeline.c
    ordering = [c.occurred_on.desc(), c.created_at.desc(), c.move.desc(), c.id.desc()]
    if request.args.get("sort") == "largest" and kind == "expense":
        ordering.insert(0, select(Tx.amount_centavos).where(Tx.id == c.id).scalar_subquery().desc())
    page = db.session.execute(select(c.id, c.move).order_by(
        *ordering).limit(limit).offset(offset)).all()
    ids = [i for i, move in page if not move]
    mids = [i for i, move in page if move]
    rows = {r.id: serialize(r) for r in db.session.scalars(select(Tx).where(Tx.id.in_(ids)))}
    for link in db.session.scalars(select(Link).where(Link.transaction_id.in_(ids))):
        rows[link.transaction_id].update(wallet_id=link.wallet_id, included_in_opening=link.included_in_opening)
    entries = {}
    for m in db.session.scalars(select(Movement).where(
            Movement.id.in_(mids) | Movement.fee_id.in_(ids))):
        data = movement_data(m)
        entries[m.id] = data
        if m.fee_id in rows:
            rows[m.fee_id]["movement"] = data
    payment = models.Payment
    for x in db.session.scalars(select(payment).where(
            payment.principal_id.in_(mids) | payment.expense_id.in_(ids))):
        if x.principal_id in entries:
            entries[x.principal_id].update(type="principal", payable_id=x.payable_id)
        if x.expense_id in rows:
            rows[x.expense_id]["payable_id"] = x.payable_id
    items = [(entries if move else rows)[i] for i, move in page if i in (entries if move else rows)]
    return jsonify(items=items, total=total, limit=limit, offset=offset,
                   sum_income_centavos=income or 0, sum_expense_centavos=expense or 0)
