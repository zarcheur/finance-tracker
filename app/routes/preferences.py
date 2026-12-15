"""Account preferences are independent of financial backups and device sessions."""
from flask import jsonify, request
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from ..categories import CATEGORIES
from ..extensions import db
from ..ownership import owner_id
from .api import api, body, Invalid

CHOICES = {"skin": ("warm", "sage", "sakura", "classic"),
           "mode": ("light", "dark", "system", "time")}
TEXT = {"displayName": 40, "avatar": 12}
FLAGS = {"privateStart", "walletAmountsHidden", "payableAmountsHidden",
         "overviewAmountsHidden", "transactionsAmountsHidden", "insightsAmountsHidden"}

# NULL means this field has never been set. An empty name or a false mask is explicit.
preferences = db.Table(
    "account_preferences",
    db.Column("owner_id", db.String(64), primary_key=True),
    *(db.Column(key, db.String(12)) for key in CHOICES),
    *(db.Column(key, db.String(limit)) for key, limit in TEXT.items()),
    *(db.Column(key, db.Boolean) for key in sorted(FLAGS)),
)


options = db.Table(
    "account_options",
    db.Column("owner_id", db.String(64), primary_key=True),
    db.Column("field", db.String(32), primary_key=True),
    db.Column("value", db.JSON, nullable=False),
)
CARDS = {"metrics", "story", "bills", "daily", "wallets", "categories",
         "recent", "trend", "heat", "largest"}
OPTIONS = {"layout", "hidden", "walletOrder", "start", "learning", "emoji", "rules", "privacy"}


def short_text(value, length):
    return (isinstance(value, str) and 0 < len(value) <= length and value == value.strip()
            and not any(ord(c) < 32 or 0xd800 <= ord(c) <= 0xdfff for c in value))


def valid_option(key, value):
    if key in {"learning", "privacy"}:
        return type(value) is bool
    if key == "start":
        return value in ("#/home", "#/transactions", "#/wallets", "#/payables", "#/insights")
    if key in {"hidden", "layout"}:
        return (isinstance(value, list) and all(isinstance(x, str) and x in CARDS for x in value)
                and len(value) == len(set(value)) and (key != "hidden" or set(value) != CARDS))
    if key == "walletOrder":
        return (isinstance(value, list) and len(value) <= 1000
                and all(type(x) is int and 0 < x < 2**53 for x in value)
                and len(set(value)) == len(value))
    if key == "emoji":
        return isinstance(value, dict) and all(
            k in CATEGORIES and short_text(v, 12) for k, v in value.items())
    return isinstance(value, dict) and len(value) <= 500 and all(
        short_text(k, 80) and isinstance(v, str) and v in CATEGORIES for k, v in value.items())


def account_preferences():
    row = db.session.execute(select(preferences).where(
        preferences.c.owner_id == owner_id())).mappings().first()
    result = dict(db.session.execute(select(options.c.field, options.c.value).where(
        options.c.owner_id == owner_id())).all())
    return {**result, **{k: v for k, v in (row or {}).items() if k != "owner_id" and v is not None}}


@api.route("/preferences", methods=["GET", "PATCH", "POST"])
def sync_preferences():
    if request.method == "GET":
        return jsonify(account_preferences())
    request.max_content_length = 256 * 1024
    values = body(set(CHOICES) | set(TEXT) | FLAGS | OPTIONS)
    extra = {key: values.pop(key) for key in sorted(values.keys() & OPTIONS)}
    for key, value in extra.items():
        if not valid_option(key, value):
            raise Invalid(key, "Invalid preference.")
    for key, value in values.items():
        if key in FLAGS:
            valid = type(value) is bool
        elif key in TEXT:
            valid = (isinstance(value, str) and len(value) <= TEXT[key]
                     and not any(ord(c) < 32 or 0xd800 <= ord(c) <= 0xdfff for c in value))
            if valid:
                values[key] = value.strip()
        else:
            valid = value in CHOICES[key]
        if not valid:
            raise Invalid(key, "Invalid preference.")

    insert = pg_insert if db.engine.dialect.name == "postgresql" else sqlite_insert
    if values:
        save_profile(insert, values)
    if extra:
        stmt = insert(options).values([dict(owner_id=owner_id(), field=k, value=v)
                                       for k, v in extra.items()])
        db.session.execute(stmt.on_conflict_do_nothing() if request.method == "POST" else
                           stmt.on_conflict_do_update(index_elements=["owner_id", "field"],
                                                      set_={"value": stmt.excluded.value}))
    db.session.commit()
    return jsonify(account_preferences())


def save_profile(insert, values):
    stmt = insert(preferences).values(owner_id=owner_id(), **values)
    updates = {key: stmt.excluded[key] for key in values}
    if request.method == "POST":
        # Import browser preferences once per field, even when two devices race.
        updates = {key: func.coalesce(preferences.c[key], value) for key, value in updates.items()}
    db.session.execute(stmt.on_conflict_do_update(index_elements=[preferences.c.owner_id], set_=updates))
