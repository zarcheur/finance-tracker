"""Account preferences are independent of financial backups and device sessions."""
from flask import jsonify, request
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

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


def account_preferences():
    row = db.session.execute(select(preferences).where(
        preferences.c.owner_id == owner_id())).mappings().first()
    return {k: v for k, v in (row or {}).items() if k != "owner_id" and v is not None}


@api.route("/preferences", methods=["GET", "PATCH", "POST"])
def sync_preferences():
    if request.method == "GET":
        return jsonify(account_preferences())
    values = body(set(CHOICES) | set(TEXT) | FLAGS)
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
    stmt = insert(preferences).values(owner_id=owner_id(), **values)
    updates = {key: stmt.excluded[key] for key in values}
    if request.method == "POST":
        # Import browser preferences once per field, even when two devices race.
        updates = {key: func.coalesce(preferences.c[key], value) for key, value in updates.items()}
    db.session.execute(stmt.on_conflict_do_update(index_elements=[preferences.c.owner_id], set_=updates))
    db.session.commit()
    return jsonify(account_preferences())
