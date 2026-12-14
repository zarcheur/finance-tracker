"""Ledger snapshots signed for one owner on this installation."""
import hmac
import json
from datetime import date, datetime

from flask import current_app, jsonify, request
from sqlalchemy import Date, DateTime, select, text

from ..extensions import db
from ..access import record
from ..ownership import owner_id
from ..models import (Allocation, Movement, Payable, Payment, SyncReceipt, Transaction,
                      Wallet, WalletAssignment, WalletProfile, utc_now)
from .api import api, Invalid, body

TABLES = [model.__table__ for model in (Wallet, WalletProfile, Transaction, WalletAssignment,
                                       Movement, Payable, Allocation, Payment, SyncReceipt)]


def signature(snapshot):
    data = json.dumps(snapshot, sort_keys=True, separators=(",", ":")).encode()
    return hmac.digest(current_app.secret_key.encode(), b"finance-ledger-v2:" + owner_id().encode() + b":" + data, "sha256").hex()


@api.get("/backup")
def backup():
    # Core queries deliberately include soft-deleted entries and transfer fees.
    if db.engine.dialect.name == "postgresql":
        db.session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"))
    snapshot = {"created": utc_now().isoformat(), "format": "finance-ledger-v2", "tables": {}}
    for table in TABLES:
        rows = db.session.execute(select(table).where(table.c.owner_id == owner_id()).order_by(*table.primary_key.columns)).mappings()
        snapshot["tables"][table.name] = [
            {k: v.isoformat() if isinstance(v, date) else v for k, v in row.items() if k != "owner_id"} for row in rows
        ]
    result = jsonify(snapshot=snapshot, signature=signature(snapshot))
    result.headers["Content-Disposition"] = 'attachment; filename="finance-ledger.json"'
    if current_app.config["FIREBASE_WEB"]:
        record(db.session, "Backup downloaded")
        db.session.commit()
    return result


@api.post("/backup/restore")
def restore_backup():
    request.max_content_length = 16 * 1024 * 1024
    data = body({"snapshot", "signature", "confirm"})
    snapshot, mac = data.get("snapshot"), data.get("signature")
    if (data.get("confirm") != "RESTORE" or not isinstance(snapshot, dict)
            or snapshot.get("format") != "finance-ledger-v2" or not isinstance(mac, str)
            or not hmac.compare_digest(mac.encode(), signature(snapshot).encode())):
        raise Invalid("backup", "Use an unmodified backup for this owner and installation and confirm RESTORE.")
    postgres = db.engine.dialect.name == "postgresql"
    if postgres:
        names = ", ".join(t.name for t in TABLES)
        db.session.execute(text(f"LOCK TABLE {names} IN ACCESS EXCLUSIVE MODE"))
    for table in reversed(TABLES):
        db.session.execute(table.delete().where(table.c.owner_id == owner_id()))
    for table in TABLES:
        rows = snapshot["tables"][table.name]
        if not rows:
            continue
        for row in rows:
            row["owner_id"] = owner_id()
            for col in table.columns:
                if row[col.name] is None:
                    continue
                if isinstance(col.type, DateTime):
                    row[col.name] = datetime.fromisoformat(row[col.name])
                elif isinstance(col.type, Date):
                    row[col.name] = date.fromisoformat(row[col.name])
        db.session.execute(table.insert(), rows)
        if postgres and "id" in table.c:
            # Never move a sequence backwards on a live installation.
            db.session.execute(text(
                "SELECT setval(seq, greatest(nextval(seq), :highest)) "
                "FROM (SELECT pg_get_serial_sequence(:name, 'id')::regclass AS seq) s"
            ), {"highest": max(r["id"] for r in rows), "name": table.name})
    if current_app.config["FIREBASE_WEB"]:
        record(db.session, "Ledger restored")
    db.session.commit()
    return jsonify(restored=True)
