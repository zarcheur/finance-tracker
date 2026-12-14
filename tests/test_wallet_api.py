from uuid import uuid4

import pytest

from .test_api import app, client, save, ITEM, PATH


def create(client, name, **fields):
    response = client.post("/api/wallets", json={"name": name, **fields})
    assert response.status_code == 201, response.text
    return response.json["id"]


def overview(client):
    response = client.get("/api/wallets")
    assert response.status_code == 200, response.text
    return response.json


def test_custom_wallets(client):
    assert overview(client)["items"] == []
    card = create(client, "Beep", kind="transit", opening_centavos=12000)
    bank = create(client, "Bank", kind="bank", aliases=["bdo"], opening_centavos=15000,
                  maintaining_centavos=20000)
    create(client, "Vault", kind="savings", opening_centavos=20000)
    cash = create(client, "Cash", opening_centavos=7000)
    data = overview(client)
    assert data["totals"] == dict(available=7000, total=54000, savings=20000,
                                  reserved=15000, restricted=12000)
    assert [w["id"] for w in data["items"] if w["default"]] == [bank]
    assert client.post("/api/wallets", json={"name": "BDO"}).status_code == 422
    assert client.patch(f"/api/wallets/{card}", json={"default": True}).status_code == 422
    assert client.patch(f"/api/wallets/{bank}", json={"archived": True}).status_code == 200
    assert overview(client)["items"][-1]["default"]
    assert client.patch(f"/api/wallets/{bank}", json={"archived": False, "default": True}).status_code == 200
    assert overview(client)["items"][1]["default"]
    assert client.patch(f"/api/wallets/{cash}", json={"classification": "restricted"}).status_code == 200
    assert overview(client)["totals"]["available"] == 0


def test_history(client):
    first, second = save(client, ITEM, ITEM)
    w = create(client, "GCash", opening_centavos=1000)
    assert overview(client)["unassigned"] == 2
    selection = {"wallet_id": w, "ids": [first["id"]]}
    assert client.post("/api/wallets/assign", json=selection).json == {"count": 1}
    assert client.post("/api/wallets/assign", json=selection).status_code == 422
    assert overview(client)["totals"]["total"] == 1000
    assert client.patch(f"{PATH}/{second['id']}", json={"wallet_id": w}).status_code == 200
    assert overview(client)["totals"]["total"] == 990
    assert client.get(PATH + "?wallet=unassigned").json["items"] == []
    assert client.patch(f"{PATH}/{first['id']}", json={"included_in_opening": False}).status_code == 200
    assert overview(client)["totals"]["total"] == 980
    assert client.patch(f"{PATH}/{first['id']}", json={"wallet_id": None}).status_code == 200
    assert overview(client)["totals"]["total"] == 990
    assert overview(client)["unassigned"] == 1


def test_transfers(client):
    a = create(client, "BDO", opening_centavos=100000)
    b = create(client, "GCash")
    url = "/api/movements"
    body = dict(source_id=a, target_id=b, occurred_on=ITEM["occurred_on"],
                amount_centavos=90000, fee_centavos=1500)
    headers = {"Idempotency-Key": str(uuid4())}
    post = lambda: client.post(url, json=body, headers=headers)
    assert post().status_code == 201
    again = post()
    assert again.status_code == 200
    path = url + "/" + str(again.json["items"][0]["id"])
    data = overview(client)
    assert [w["current"] for w in data["items"]] == [8500, 90000]
    assert data["fees"] == 1500
    assert client.get("/api/summary").json["expense_centavos"] == 1500
    assert client.get("/api/summary").json["income_centavos"] == 0
    assert client.get(PATH + f"?include_moves=1&wallet={b}&type=transfer").json["total"] == 1
    fee = client.get(PATH).json["items"][0]
    assert client.delete(PATH + "/" + str(fee["id"])).status_code == 422
    body.update(source_id=b, target_id=a, amount_centavos=50000, fee_centavos=500)
    assert post().status_code == 422
    assert client.patch(path, json=body).status_code == 200
    assert [w["current"] for w in overview(client)["items"]] == [150000, -50500]
    assert client.delete(path).status_code == 200
    assert post().status_code == 422
    assert overview(client)["totals"]["total"] == 100000
    assert client.get(PATH + "?include_moves=1").json["total"] == 0
    assert client.post(path + "/restore").status_code == 200
    assert overview(client)["fees"] == 500
    assert client.patch(path, json=dict(body, fee_centavos=0)).status_code == 200
    assert overview(client)["fees"] == 0
    assert client.get(PATH + "?include_moves=1").json["total"] == 1


def test_reconcile(client):
    wid = create(client, "Cash", opening_centavos=2000)
    payload = dict(source_id=wid, occurred_on=ITEM["occurred_on"], description="Counted coins",
                   recorded_centavos=2000, actual_centavos=1900)
    move = client.post("/api/movements", json=payload).json["items"][0]
    assert client.post("/api/movements", json=payload).status_code == 422
    assert move["amount_centavos"] == -100
    assert overview(client)["totals"]["available"] == 1900
    assert client.get(PATH).json["total"] == 0
    assert client.get(PATH + "?include_moves=1&type=adjustment").json["total"] == 1
    assert client.delete("/api/movements/" + str(move["id"])).status_code == 200
    assert overview(client)["totals"]["available"] == 2000


@pytest.mark.parametrize("text,src,dst,fee", [
    ("Transfer 1000 from BDO to GCash with 10 fee", "BDO", "GCash", 1000),
    ("Withdraw 2000 from BDO", "BDO", "Cash", 0),
    ("Cash in 500 to GCash from cash", "Cash", "GCash", 0),
    ("Reload Beep 200 using GCash", "GCash", "Beep", 0),
    ("Move 1000 from Maya to Maya Savings", "Maya", "Maya Savings", 0),
    ("Cash out 500 from GCash with 15 fee", "GCash", "Cash", 1500),
])
def test_parse_movements(client, text, src, dst, fee):
    names = {name: create(client, name, kind="cash" if name == "Cash" else "bank")
             for name in ["BDO", "Cash", "GCash", "Beep", "Maya", "Maya Savings"]}
    data = client.post("/api/parse", json={"text": text}).json["transfer"]
    assert (data["source_id"], data["target_id"], data["fee_centavos"]) == (names[src], names[dst], fee)
    assert data["amount_centavos"] > 0


def test_wallet_aware_batch(client):
    default = create(client, "Cash")
    gc = create(client, "GCash", aliases=["gc"])
    for text, wid in [("lunch 30", default), ("nagbayad 50 sa jeep gamit gc", gc)]:
        assert client.post("/api/parse", json={"text": text}).json["items"][0]["wallet_id"] == wid
    assert client.post(PATH, json={"items": [ITEM, dict(ITEM, wallet_id=9999)]}).status_code == 422
    assert client.get(PATH).json["total"] == 0
    headers = {"Idempotency-Key": str(uuid4())}
    for status in [201, 200]:
        assert client.post(PATH, json={"items": [dict(ITEM, wallet_id=gc)]}, headers=headers).status_code == status
    assert overview(client)["items"][1]["current"] == -10


@pytest.mark.parametrize("method,path", [
    ("GET", "/api/wallets"), ("POST", "/api/wallets"), ("PATCH", "/api/wallets/1"),
    ("POST", "/api/wallets/assign"), ("POST", "/api/movements"),
    ("PATCH", "/api/movements/1"), ("DELETE", "/api/movements/1"),
    ("POST", "/api/movements/1/restore"),
])
def test_wallet_security(app, client, method, path):
    assert app.test_client().open(path, method=method).status_code == 401
    if method != "GET":
        client.environ_base.pop("HTTP_X_CSRF_TOKEN")
        assert client.open(path, method=method).status_code == 403


def test_move_validation_and_deleted_retry(client):
    a = create(client, "A")
    b = create(client, "B")
    url = "/api/movements"
    payload = dict(source_id=a, target_id=b, amount_centavos=100, fee_centavos=1,
                   occurred_on=ITEM["occurred_on"])
    for bad in [dict(target_id=a), dict(amount_centavos=0), dict(fee_centavos=-1),
                dict(source_id=True), dict(occurred_on="2026-12-12"), dict(target_id=None)]:
        assert client.post(url, json=payload | bad).status_code == 422
    headers = {"Idempotency-Key": str(uuid4())}
    move = client.post(url, json=payload, headers=headers).json["items"][0]
    client.delete(f"{url}/{move['id']}")
    assert client.post(url, json=payload, headers=headers).json == {"items": []}
    assert overview(client)["fees"] == 0
    assert client.get(PATH + "?include_moves=1").json["items"] == []


def test_overview_daily_balances_and_drilldown(client):
    bank = create(client, "BDO", opening_centavos=100000, opening_date="2026-11-01")
    mobile = create(client, "GCash")
    save(client, dict(ITEM, wallet_id=bank, occurred_on="2026-11-30"),
         dict(ITEM, wallet_id=bank, type="income", category="gift", amount_centavos=4000))
    move = dict(source_id=bank, target_id=mobile, occurred_on=ITEM["occurred_on"],
                amount_centavos=5000, fee_centavos=1000)
    assert client.post("/api/movements", json=move, headers={"Idempotency-Key": str(uuid4())}).status_code == 201
    assert [w["today_net"] for w in overview(client)["items"]] == [3000, 0]
    days = client.get("/api/summary").json["recent_days"]
    assert len(days) == 14
    assert days[0]["date"] == "2026-11-30" and days[0]["expense_centavos"] == 10
    assert days[-1]["expense_centavos"] == 1000
    url = PATH + "?include_moves=1&month=all&day="
    result = client.get(url + "2026-12-13").json
    assert result["total"] == 3 and result["sum_expense_centavos"] == 1000
    assert client.get(url + "2026-11-30").json["total"] == 1
    assert client.get(url + "2026-12-12").json["total"] == 0
    assert client.get(url + "bad").status_code == 422
