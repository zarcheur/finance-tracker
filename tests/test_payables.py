from datetime import date

import pytest

from app import models
from .test_api import app, client, ITEM, save
from .test_wallet_api import create, overview

URL = "/api/payables"
TODAY = "2026-12-13"


def add(client, **values):
    data = dict(name="Electricity", amount_centavos=50000, due="2026-12-20") | values
    response = client.post(URL, json=data)
    assert response.status_code == 201, response.text
    return response.json["id"]


def entries(client):
    result = client.post(URL + "/refresh")
    assert result.status_code == 200, result.text
    return result.json["items"]


def entry(client, pid):
    return next(p for p in entries(client) if p["id"] == pid)


def change(client, pid, operation, expected=200, **data):
    data.setdefault("version", entry(client, pid)["version"])
    response = client.post(f"{URL}/{pid}/{operation}", json=data)
    assert response.status_code == expected, response.text
    return response.json


def test_split_funding_and_payment(client):
    a = create(client, "BDO", kind="bank", opening_centavos=100000, maintaining_centavos=20000)
    b = create(client, "GCash", opening_centavos=30000)
    pid = add(client)
    change(client, pid, "allocate", wallet_id=a, amount_centavos=30000)
    change(client, pid, "allocate", wallet_id=b, amount_centavos=20000)
    assert overview(client)["totals"]["available"] == 60000
    assert overview(client)["totals"]["total"] == 130000
    assert client.get("/api/summary").json["expense_centavos"] == 0
    assert client.patch(f"/api/wallets/{a}", json={"archived": True}).status_code == 422
    version = entry(client, pid)["version"]
    change(client, pid, "pay", 201, wallet_id=b, amount_centavos=10000, date=TODAY, version=version)
    change(client, pid, "pay", 422, wallet_id=b, amount_centavos=10000, date=TODAY, version=version)
    assert overview(client)["allocated"] == 40000
    assert overview(client)["totals"]["available"] == 60000
    assert client.get("/api/summary").json["expense_centavos"] == 10000
    change(client, pid, "pay", 201, wallet_id=a, amount_centavos=40000, date=TODAY)
    assert overview(client)["allocated"] == 0
    assert entry(client, pid)["remaining"] == 0
    assert overview(client)["totals"]["total"] == 80000
    assert client.get("/api/summary").json["expense_centavos"] == 50000
    assert len(entry(client, pid)["payments"]) == 2


def test_loan_charges_and_reversal(client):
    a = create(client, "Cash", opening_centavos=100000)
    pid = add(client, kind="loan")
    paid = change(client, pid, "pay", 201, wallet_id=a, amount_centavos=30000, charges=2500, date=TODAY)
    assert overview(client)["totals"]["total"] == 67500
    assert entry(client, pid)["remaining"] == 20000
    assert client.get("/api/summary").json["expense_centavos"] == 2500
    rows = client.get("/api/transactions?include_moves=1").json["items"]
    assert {row["type"] for row in rows} == {"expense", "principal"}
    for row in rows:
        assert row["payable_id"] == pid
        path = "movements" if row["type"] == "principal" else "transactions"
        assert client.delete(f"/api/{path}/{row['id']}").status_code == 422
    change(client, pid, "reverse", payment_id=paid["id"])
    change(client, pid, "reverse", 422, payment_id=paid["id"])
    assert entry(client, pid)["remaining"] == 50000
    assert overview(client)["totals"]["total"] == 100000
    assert client.get("/api/summary").json["expense_centavos"] == 0
    assert client.get("/api/transactions?include_moves=1").json["total"] == 0


def test_limits_and_cancellation(client):
    a = create(client, "Bank", opening_centavos=50000, maintaining_centavos=20000)
    b = create(client, "Beep", kind="transit", opening_centavos=90000)
    pid = add(client)
    for wid, value in [(a, 30001), (a, -1), (a, True), (b, 100)]:
        change(client, pid, "allocate", 422, wallet_id=wid, amount_centavos=value)
    change(client, pid, "allocate", wallet_id=a, amount_centavos=25000)
    other = add(client, name="Rent")
    change(client, other, "allocate", 422, wallet_id=a, amount_centavos=6000)
    change(client, other, "pay", 422, wallet_id=a, amount_centavos=6000, date=TODAY)
    change(client, pid, "pay", 422, wallet_id=a, amount_centavos=50001, date=TODAY)
    assert overview(client)["allocated"] == 25000
    change(client, pid, "allocate", wallet_id=a, amount_centavos=15000)
    change(client, pid, "cancel")
    assert overview(client)["totals"]["available"] == 30000
    change(client, pid, "allocate", 422, wallet_id=a, amount_centavos=1)
    assert entry(client, pid)["cancelled"]


def test_calendar_recurrence(client, monkeypatch):
    add(client, due="2026-12-31", frequency="monthly")
    monkeypatch.setattr(models, "today", lambda: date(2027, 3, 1))
    for _ in range(2):
        rows = entries(client)
        assert [p["due"] for p in rows] == ["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]
        assert rows[-1]["frequency"] == "monthly"
        assert all(p["remaining"] == 50000 for p in rows)
    change(client, rows[-1]["id"], "cancel")
    monkeypatch.setattr(models, "today", lambda: date(2027, 5, 1))
    assert len(entries(client)) == 4


def test_weekly_settlement(client):
    a = create(client, "Cash", opening_centavos=80000)
    pid = add(client, frequency="weekly")
    assert entry(client, pid)["days"] == 7
    change(client, pid, "pay", 201, wallet_id=a, amount_centavos=50000, date=TODAY)
    rows = entries(client)
    assert rows[-1]["due"] == "2026-12-27"
    assert rows[-1]["payments"] == [] and rows[-1]["allocations"] == []


def test_natural_commands_are_drafts(client):
    wid = create(client, "BDO", aliases=["Bank"], opening_centavos=900000)
    pid = add(client, name="Electricity bill")
    for verb, action in [("Allocate", "allocate"), ("Pay", "pay")]:
        result = client.post("/api/parse", json={"text": f"{verb} 200 from Bank for electricity"})
        assert result.json["payable"] == dict(id=pid, wallet_id=wid, action=action, amount=20000)
    draft = client.post("/api/parse", json={"text": "Add loan Tuition 2000 due 2027-02-01"})
    assert draft.json["payable"]["name"] == "Tuition"
    assert draft.json["payable"]["amount"] == 200000
    assert len(entries(client)) == 1
    assert overview(client)["allocated"] == 0
    assert client.get("/api/transactions").json["total"] == 0


def test_reservations_after_spending(client):
    a = create(client, "Cash", opening_centavos=80000)
    pid = add(client)
    change(client, pid, "allocate", wallet_id=a, amount_centavos=50000)
    save(client, dict(ITEM, wallet_id=a, amount_centavos=40000))
    assert overview(client)["totals"]["available"] == 0
    assert overview(client)["allocated"] == 50000
    change(client, pid, "allocate", wallet_id=a, amount_centavos=0)
    assert overview(client)["totals"]["available"] == 40000


@pytest.mark.parametrize("suffix", ["", "/refresh", "/1/pay", "/1/cancel", "/1/reverse", "/1/allocate"])
def test_security(app, client, suffix):
    assert app.test_client().post(URL + suffix).status_code == 401
    client.environ_base.pop("HTTP_X_CSRF_TOKEN")
    assert client.post(URL + suffix).status_code == 403


def test_home_thresholds_and_early_release(client):
    wid = create(client, "Cash", opening_centavos=150000)
    for days in [-1, 0, 1, 3, 7, 8]:
        pid = add(client, due=f"2026-12-{13 + days}")
        assert entry(client, pid)["days"] == days
    change(client, pid, "allocate", wallet_id=wid, amount_centavos=50000)
    first = entry(client, pid)
    change(client, pid, "allocate", wallet_id=wid, amount_centavos=0)
    change(client, pid, "allocate", 422, wallet_id=wid, amount_centavos=100, version=first["version"])
    assert overview(client)["allocated"] == 0


def test_loan_no_interest_and_protected_payment(client):
    wid = create(client, "Cash", opening_centavos=50000, maintaining_centavos=2000)
    pid = add(client, kind="loan")
    change(client, pid, "pay", 422, wallet_id=wid, amount_centavos=50000, date=TODAY)
    change(client, pid, "pay", 201, wallet_id=wid, amount_centavos=50000, date=TODAY, confirm=True)
    assert overview(client)["totals"]["total"] == 0
    assert client.get("/api/summary").json["expense_centavos"] == 0
    assert client.get("/api/transactions?include_moves=1&type=adjustment").json["total"] == 0
    assert client.get("/api/transactions?include_moves=1").json["items"][0]["type"] == "principal"


def test_edit(client):
    pid = add(client)
    fields = dict(name="Rent", due=TODAY, amount_centavos=900, version=entry(client, pid)["version"])
    assert client.patch(f"{URL}/{pid}", json=fields).status_code == 200
    assert entry(client, pid)["remaining"] == 900
    assert client.patch(f"{URL}/{pid}", json=fields).status_code == 422


@pytest.mark.parametrize("frequency,end,expected", [
    ("monthly", "2027-02-28", ["2026-12-31", "2027-01-31", "2027-02-28"]),
    ("monthly", "2027-02-27", ["2026-12-31", "2027-01-31"]),
    ("weekly", "2027-01-07", ["2026-12-31", "2027-01-07"]),
    ("monthly", "2026-12-31", ["2026-12-31"]),
])
def test_inclusive_end(client, monkeypatch, frequency, end, expected):
    add(client, frequency=frequency, due="2026-12-31", end_on=end)
    monkeypatch.setattr(models, "today", lambda: date(2027, 4, 1))
    for _ in range(2):
        assert [p["due"] for p in entries(client)] == expected


def test_change_funded_schedule(client):
    wid = create(client, "Cash", opening_centavos=100000)
    pid = add(client, frequency="monthly")
    change(client, pid, "allocate", wallet_id=wid, amount_centavos=20000)
    change(client, pid, "pay", 201, wallet_id=wid, amount_centavos=10000, date=TODAY)
    data = dict(version=entry(client, pid)["version"], frequency="monthly")
    assert client.patch(f"{URL}/{pid}", json=data | {"end_on": TODAY}).status_code == 422
    assert client.patch(f"{URL}/{pid}", json=data | {"end_on": "2027-01-20"}).status_code == 200
    assert overview(client)["allocated"] == 10000
    change(client, pid, "pay", 201, wallet_id=wid, amount_centavos=40000, date=TODAY)
    last = entries(client)[-1]
    assert last["due"] == last["end_on"] == "2027-01-20"
    change(client, last["id"], "pay", 201, wallet_id=wid, amount_centavos=50000, date=TODAY)
    assert len(entries(client)) == 2
