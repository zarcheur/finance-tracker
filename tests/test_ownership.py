"""Two trusted principals, authorized one at a time against the same database."""
from datetime import date
from uuid import uuid4

import pytest
from sqlalchemy.exc import IntegrityError

from app import models
from app.extensions import db
from .test_api import ITEM, PATH, save
from .test_firebase import app, token
from .test_payables import add, change, entries, TODAY
from .test_wallet_api import create, overview


def login(app, uid):
    app.config["FIREBASE_OWNER_UID"] = uid
    client = app.test_client()
    client.get("/login")
    with client.session_transaction() as s:
        csrf = s["csrf_token"]
    result = client.post("/login", json={"idToken": token(sub=uid)}, headers={"X-CSRF-Token": csrf})
    assert result.status_code == 200
    with client.session_transaction() as s:
        client.environ_base["HTTP_X_CSRF_TOKEN"] = s["csrf_token"]
    client.environ_base["HTTP_AUTHORIZATION"] = "Bearer " + token(sub=uid)
    return client


def test_two_ledgers(app, monkeypatch):
    monkeypatch.setattr(models, "today", lambda: date.fromisoformat(TODAY))
    a = login(app, "alice")
    cash = create(a, "Cash", opening_centavos=200000)
    bank = create(a, "Bank")
    key = {"Idempotency-Key": str(uuid4())}
    move_key = {"Idempotency-Key": str(uuid4())}
    data = dict(source_id=cash, target_id=bank, occurred_on=TODAY,
                amount_centavos=10000, fee_centavos=200)
    mid = a.post("/api/movements", json=data, headers=move_key).json["items"][0]["id"]
    payload = {"items": [dict(ITEM, description="Private lunch", wallet_id=cash)]}
    tid = a.post(PATH, json=payload, headers=key).json["items"][0]["id"]
    removed = save(a, dict(ITEM, description="Hidden purchase"))[0]["id"]
    assert a.delete(f"{PATH}/{removed}").status_code == 200
    pid = add(a, name="Private bill")
    change(a, pid, "allocate", wallet_id=cash, amount_centavos=10000)
    change(a, pid, "pay", 201, wallet_id=cash, amount_centavos=3000, date=TODAY)
    snapshot = a.get("/api/backup").json
    before = overview(a)
    bills = entries(a)

    b = login(app, "bob")
    assert a.get(PATH).status_code == 401
    assert overview(b)["items"] == [] and entries(b) == []
    assert b.get(PATH+"?include_moves=1").json["total"] == 0
    assert b.get("/api/summary").json["expense_centavos"] == 0
    assert b.get("/api/report").json["daily"][-1]["balance"] == 0
    assert b.get("/api/recently-deleted").json["items"] == []
    assert "Private" not in b.get("/api/export.csv").text
    assert not any(b.get("/api/backup").json["snapshot"]["tables"].values())
    assert not b.post("/api/duplicates", json=payload).json["duplicate"]
    assert b.post("/api/backup/restore", json=dict(snapshot, confirm="RESTORE")).status_code == 422
    assert b.patch(f"/api/wallets/{cash}", json={"name":"Changed"}).status_code == 404
    assert b.delete(f"{PATH}/{tid}").status_code == 404
    assert b.post(f"{PATH}/{removed}/restore").status_code == 404
    assert b.delete(f"/api/movements/{mid}").status_code == 404
    assert b.post(f"/api/payables/{pid}/cancel", json={"version":bills[0]["version"]}).status_code == 404
    wallet = create(b, "Cash", opening_centavos=30000)
    other = create(b, "Bank")
    assert b.post("/api/movements", json=dict(data,source_id=wallet)).status_code in (404,422)
    assert b.post(PATH, json=payload).status_code in (404,422)
    own = dict(data,source_id=wallet,target_id=other)
    assert b.post("/api/movements", json=own, headers=move_key).status_code == 201
    assert b.post(PATH, json={"items":[ITEM]}, headers=key).status_code == 201
    assert b.get(PATH+"?include_moves=1").json["total"] == 3
    assert b.get("/api/report").json["daily"][-1]["balance"] == 29800
    bdata = b.get("/api/backup").json
    save(b, ITEM)
    assert b.post("/api/backup/restore", json=dict(bdata, confirm="RESTORE")).status_code == 200
    assert b.get(PATH+"?include_moves=1").json["total"] == 3
    app.config["FIREBASE_OWNER_UID"] = "alice"
    assert overview(a) == before
    assert entries(a) == bills
    assert a.get("/api/backup").json["snapshot"]["tables"] == snapshot["snapshot"]["tables"]


def test_db_rejects_mixed_owner_links(app):
    a = login(app, "alice")
    wallet = create(a, "Cash")
    b = login(app, "bob")
    tx = save(b, ITEM)[0]["id"]
    with app.app_context():
        db.session.add(models.WalletAssignment(wallet_id=wallet, transaction_id=tx))
        with pytest.raises(IntegrityError):
            db.session.commit()
        db.session.rollback()
