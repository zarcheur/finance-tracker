"""Owner-only payable ledger. Reservations never post to the cash-flow ledger."""
import re
from calendar import monthrange
from datetime import timedelta

from flask import abort, jsonify
from sqlalchemy import select
from sqlalchemy.orm.exc import StaleDataError

from .. import models
from ..extensions import db
from ..models import Allocation, Movement, Payable, Payment, Transaction, WalletAssignment
from ..parser.amount import candidates
from ..wallets import balance_for
from .api import api, Invalid, body, check_kind, clean, iso_day
from .wallet import active, cents

FIELDS = {"name", "payee", "notes", "due", "amount_centavos", "kind", "category", "frequency"}


@api.errorhandler(StaleDataError)
def stale(_error):
    db.session.rollback()
    return jsonify(error={"message": "This record changed. Refresh before trying again."}), 409


def record(pid, data):
    if pid > 2147483647:
        abort(404)
    p = db.session.scalar(select(Payable).where(Payable.id == pid).with_for_update())
    if not p:
        abort(404)
    if type(data.get("version")) is not int or data["version"] != p.version:
        raise Invalid("version", "This payable changed. Refresh and try again.")
    if p.cancelled:
        raise Invalid("payable", "This payable was cancelled.")
    # Allocation and payment writes also advance the parent version.
    p.version += 1
    return p


def related(model, pid):
    return db.session.scalars(select(model).where(model.payable_id == pid)).all()


def remaining(p):
    return p.amount_centavos - sum(x.amount_centavos for x in related(Payment, p.id) if not x.reversed_at)


def schedule(p, data):
    frequency = data.get("frequency", "once")
    if frequency not in ("once", "weekly", "monthly"):
        raise Invalid("frequency", "Choose a valid frequency.")
    if frequency != "once" and p.due < models.today() - timedelta(days=365):
        raise Invalid("due", "Start recurring payments within the past year.")
    end = data.get("end_on")
    if end is not None:
        end = iso_day(end, "end_on")
        if frequency == "once" or end < p.due:
            raise Invalid("end_on", "Choose an end date on or after the first recurring due date.")
    if p.frequency != frequency:
        p.anchor = p.due.day
    p.frequency = frequency
    p.end_on = end


def configure(p, data):
    p.name = clean(data.get("name"), "name", 80)
    for key, limit in (("payee", 100), ("notes", 500)):
        value = data.get(key, "")
        setattr(p, key, clean(value, key, limit) if value != "" else "")
    p.kind = data.get("kind", "bill")
    if p.kind not in ("bill", "loan"):
        raise Invalid("kind", "Choose a valid obligation and frequency.")
    p.category = data.get("category", "bills")
    if not p.category:
        raise Invalid("category", "Choose a category.")
    check_kind("expense", p.category)
    p.amount_centavos = cents(data.get("amount_centavos"), "amount", 1)
    day = iso_day(data.get("due"), "due")
    if p.due != day:
        p.anchor = day.day
    p.due = day
    schedule(p, data)


@api.post("/payables")
def create_payable():
    p = Payable()
    configure(p, body(FIELDS | {"end_on"}))
    db.session.add(p)
    db.session.commit()
    return jsonify(id=p.id), 201


@api.patch("/payables/<int:pid>")
def edit_payable(pid):
    data = body(FIELDS | {"version", "end_on"})
    p = record(pid, data)
    if db.session.scalar(select(Payable.id).where(Payable.previous_id == pid)):
        raise Invalid("payable", "Edit the latest occurrence instead.")
    if "frequency" in data and data.keys() <= {"version", "frequency", "end_on"}:
        if not remaining(p):
            raise Invalid("payable", "Choose an outstanding payable.")
        schedule(p, data)
    else:
        if related(Payment, pid) or related(Allocation, pid):
            raise Invalid("payable", "Only the repeat schedule can change after funding or payment.")
        configure(p, data)
    db.session.commit()
    return jsonify(id=pid)


def next_due(p):
    if p.due.year == 9999 and p.due.month == 12:
        return None
    if p.frequency == "weekly":
        return p.due + timedelta(days=7)
    if p.frequency == "monthly":
        first = p.due.replace(day=28) + timedelta(days=4)
        return first.replace(day=min(p.anchor, monthrange(first.year, first.month)[1]))


def advance(p, settled=False):
    """Generate once on settlement or due date, preserving e.g. Jan 31 → Feb 28 → Mar 31."""
    while p.frequency != "once" and (p.due <= models.today() or settled):
        day = next_due(p)
        if not day or (p.end_on and day > p.end_on):
            return
        child = Payable(previous_id=p.id, due=day, anchor=p.anchor, end_on=p.end_on,
                        **{key: getattr(p, key) for key in FIELDS - {"due"}})
        p.frequency = "once"
        db.session.add(child)
        db.session.flush()
        p, settled = child, False


@api.post("/payables/refresh")
def refresh_payables():
    # Called on app open and on return to the tab. No background worker required.
    recurring = select(Payable).where(Payable.frequency != "once", Payable.cancelled.is_(False),
                                      Payable.due <= models.today()).order_by(Payable.id)
    for p in db.session.scalars(recurring.with_for_update()).all():
        advance(p)
    db.session.commit()
    entries = {}
    for p in db.session.scalars(select(Payable).order_by(Payable.due, Payable.id)):
        if p.previous_id in entries:
            entries[p.previous_id]["has_next"] = True
        entries[p.id] = dict(id=p.id, version=p.version, cancelled=p.cancelled,
                             end_on=p.end_on.isoformat() if p.end_on else None,
                             due=p.due.isoformat(), days=(p.due - models.today()).days,
                             remaining=p.amount_centavos, allocations=[], payments=[],
                             **{key: getattr(p, key) for key in FIELDS - {"due"}})
    for a in db.session.scalars(select(Allocation)):
        if a.payable_id in entries:
            entries[a.payable_id]["allocations"].append(dict(wallet_id=a.wallet_id, amount=a.amount_centavos))
    for x in db.session.scalars(select(Payment).order_by(Payment.id.desc())):
        item = entries.get(x.payable_id)
        if item:
            if not x.reversed_at:
                item["remaining"] -= x.amount_centavos
            item["payments"].append(dict(id=x.id, wallet_id=x.wallet_id, amount=x.amount_centavos,
                                         charges=x.charges, date=x.occurred_on.isoformat(),
                                         reversed=bool(x.reversed_at)))
    return jsonify(items=list(entries.values()))


@api.post("/payables/<int:pid>/cancel")
def cancel(pid):
    p = record(pid, body({"version"}))
    if not remaining(p):
        raise Invalid("payable", "This obligation is already settled.")
    for a in related(Allocation, pid):
        db.session.delete(a)
    p.cancelled = True
    p.frequency = "once"
    db.session.commit()
    return jsonify(id=pid)


@api.post("/payables/<int:pid>/allocate")
def allocate(pid):
    data = body({"version", "wallet_id", "amount_centavos"})
    p = record(pid, data)
    w = active(data.get("wallet_id"))
    value = cents(data.get("amount_centavos"), "amount")
    amounts = {a.wallet_id: a for a in related(Allocation, pid)}
    current = amounts.pop(w.id, None)
    if value + sum(a.amount_centavos for a in amounts.values()) > remaining(p):
        raise Invalid("amount", "Reserve no more than the outstanding amount.")
    previous = current.amount_centavos if current else 0
    if value > previous + balance_for(w).available:
        raise Invalid("wallet", "Insufficient spendable funds. Choose a liquid wallet or a smaller amount.")
    if value:
        if current:
            current.amount_centavos = value
        else:
            db.session.add(Allocation(payable_id=pid, wallet_id=w.id, amount_centavos=value))
    elif current:
        db.session.delete(current)
    db.session.commit()
    return jsonify(id=pid)


def release(pid, wid, amount, outstanding):
    # Consume the paying wallet first. Release other holds only if they exceed the new debt.
    holds = sorted(related(Allocation, pid), key=lambda a: (a.wallet_id != wid, a.wallet_id))
    excess = sum(a.amount_centavos for a in holds) - outstanding
    for hold in holds:
        take = min(hold.amount_centavos, amount if hold.wallet_id == wid else max(0, excess))
        excess -= take
        if take == hold.amount_centavos:
            db.session.delete(hold)
        else:
            hold.amount_centavos -= take


@api.post("/payables/<int:pid>/pay")
def pay(pid):
    data = body({"version", "wallet_id", "amount_centavos", "charges", "date", "confirm"})
    p = record(pid, data)
    w = active(data.get("wallet_id"))
    day = iso_day(data.get("date"), "date")
    if not w.opening_date <= day <= models.today():
        raise Invalid("date", "Choose a date from wallet opening through today.")
    value = cents(data.get("amount_centavos"), "amount", 1)
    charges = cents(data.get("charges", 0), "charges")
    if p.kind == "bill" and charges:
        raise Invalid("charges", "Extra charges apply to loan principal only.")
    left = remaining(p) - value
    if left < 0:
        raise Invalid("amount", "Payment exceeds the outstanding amount.")
    release(pid, w.id, value, left)
    b = balance_for(w)
    if b.savings or b.restricted:
        raise Invalid("wallet", "Select a liquid wallet.")
    if value + charges > b.available and data.get("confirm") is not True:
        raise Invalid("wallet", "Payment would use protected funds. Check wallet balances and confirm.")
    payment = Payment(payable_id=pid, wallet_id=w.id, amount_centavos=value, charges=charges, occurred_on=day)
    if p.kind == "loan":
        principal = Movement(source_id=w.id, amount_centavos=-value, occurred_on=day,
                             description="Loan principal · " + p.name)
        db.session.add(principal)
        db.session.flush()
        payment.principal_id = principal.id
    if p.kind == "bill" or charges:
        label = "Bill payment" if p.kind == "bill" else "Interest and fees"
        expense = Transaction(type="expense", amount_centavos=value if p.kind == "bill" else charges,
                              category=p.category, occurred_on=day, description=label + " · " + p.name)
        db.session.add(expense)
        db.session.flush()
        db.session.add(WalletAssignment(transaction_id=expense.id, wallet_id=w.id, included_in_opening=False))
        payment.expense_id = expense.id
    db.session.add(payment)
    if not left:
        advance(p, settled=True)
    db.session.commit()
    return jsonify(id=payment.id), 201


@api.post("/payables/<int:pid>/reverse")
def reverse_payment(pid):
    data = body({"version", "payment_id"})
    record(pid, data)
    x = next((x for x in related(Payment, pid) if x.id == data.get("payment_id")), None)
    if not x or x.reversed_at or type(data.get("payment_id")) is not int:
        raise Invalid("payment", "Select a current payment.")
    x.reversed_at = models.utc_now()
    if x.expense_id:
        db.session.get(Transaction, x.expense_id).deleted_at = x.reversed_at
    if x.principal_id:
        db.session.get(Movement, x.principal_id).deleted_at = x.reversed_at
    db.session.commit()
    return jsonify(id=pid)


def parse_command(text, rows, prefs):
    """Return a draft only. Require explicit wallets, never guess between installments."""
    verb = re.match(r"^(allocate|reserve|set aside|pay|paid|add payable|add loan)\s+", text, re.I)
    if not verb:
        return None
    command = verb.group(1).lower()
    rest = text[verb.end():]
    if command.startswith("add "):
        match = re.fullmatch(r"(.+?)\s+due\s+(\d{4}-\d{2}-\d{2})", rest, re.I)
        if not match:
            raise Invalid("text", "Try Add payable Electricity 2500 due 2026-12-20.")
        head, day = match.groups()
        values = candidates(head)
        if len(values) != 1:
            raise Invalid("text", "Give one amount and a due date.")
        v = values[0]
        return dict(action="create", name=(head[:v.start] + head[v.end:]).strip(),
                    amount=cents(v.cents, "amount", 1), due=iso_day(day, "due").isoformat(),
                    kind="loan" if command == "add loan" else "bill")

    is_payment = command in ("pay", "paid")
    parts = re.split(r"\s+(?:from|using)\s+", rest, maxsplit=1, flags=re.I)
    if len(parts) != 2:
        if is_payment:
            return None
        raise Invalid("text", "Try Allocate 2000 from BDO for Electricity.")
    head, source = parts
    source, *suffix = re.split(r"\s+for\s+", source, maxsplit=1, flags=re.I)
    values = candidates(head)
    if len(values) != 1:
        if is_payment and command == "paid":
            return None
        raise Invalid("text", "Enter one payment or allocation at a time.")
    v = values[0]
    name = suffix[0] if suffix else (head[:v.start] + head[v.end:]).strip()
    name = re.sub(r"^(?:for|to)\s+", "", name, flags=re.I).casefold()
    bills = [p for p in db.session.scalars(select(Payable).where(Payable.cancelled.is_(False))
             .order_by(Payable.due, Payable.id)) if name and name in p.name.casefold() and remaining(p)]
    if not bills and is_payment:
        if command == "pay" and suffix:
            raise Invalid("text", "Choose an open payable, or use Spent to record a separate expense.")
        return None
    exact = [p for p in bills if name == p.name.casefold()]
    bills = exact or bills
    if not bills or len({p.name.casefold() for p in bills}) > 1:
        raise Invalid("text", "Use the name of one open payable.")
    for w in rows:
        labels = [w.name] + (prefs[w.id].aliases if w.id in prefs else [])
        if not w.archived_at and source.strip().casefold() in {s.casefold() for s in labels}:
            return dict(action="pay" if is_payment else "allocate", id=bills[0].id,
                        wallet_id=w.id, amount=cents(v.cents, "amount", 1))
    raise Invalid("text", "Use an active wallet name or alias.")
