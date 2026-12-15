"""Coverage for the personalized dashboard and signed ledger backups."""
from uuid import uuid4

from .test_api import app, client, save, ITEM, PATH
from .test_wallet_api import create, overview


def test_periods_and_balance(client):
    bank = create(client, "BDO", opening_centavos=100000, opening_date="2026-11-01")
    gcash = create(client, "GCash", aliases=["gc"])
    save(client, dict(ITEM, occurred_on="2026-11-25", wallet_id=bank),
         dict(ITEM, occurred_on="2026-11-01", amount_centavos=350, wallet_id=bank))
    data = dict(source_id=bank, target_id=gcash, fee_centavos=1500,
                amount_centavos=50000, occurred_on=ITEM["occurred_on"])
    move = client.post("/api/movements", json=data, headers={"Idempotency-Key":str(uuid4())})
    assert move.status_code == 201
    report = client.get("/api/report?period=30").json
    assert len(report["daily"]) == 30
    assert report["daily"][0]["date"] == "2026-11-14"
    assert report["expense_centavos"] == 1510
    assert report["previous"]["expense_centavos"] == 350
    assert report["daily"][-1]["balance"] == 98140 == overview(client)["totals"]["total"]
    assert len(client.get("/api/report?period=7").json["daily"]) == 7
    assert len(client.get("/api/report?period=month&month=2026-11").json["daily"]) == 30
    assert client.get("/api/report?period=0").status_code == 422
    url = PATH + "?month=all&from=2026-11-14&to=2026-12-13&include_moves=1"
    assert client.get(url).json["total"] == 3
    assert client.get(url + "&sort=largest&type=expense").json["items"][0]["amount_centavos"] == 1500
    for text, value, fee in [("BDO to GCash 1k", 100000, 0), ("500 bdo to gc fee 15", 50000, 1500)]:
        entry = client.post("/api/parse", json={"text":text}).json["transfer"]
        assert (entry["amount_centavos"], entry["fee_centavos"]) == (value,fee)
        assert (entry["source_id"], entry["target_id"]) == (bank,gcash)
    assert client.post("/api/duplicates", json={"items":[data]}).json["duplicate"]
    mid = move.json["items"][0]["id"]
    assert client.delete(f"/api/movements/{mid}").status_code == 200
    deleted = client.get("/api/recently-deleted").json["items"]
    assert len(deleted) == 1 and deleted[0]["kind"] == "movements"
    assert client.post(f"/api/movements/{mid}/restore").status_code == 200
    assert client.get("/api/report").json["daily"][-1]["balance"] == 98140


def test_duplicate_and_recovery(client):
    assert not client.post("/api/duplicates", json={"items":[ITEM]}).json["duplicate"]
    assert client.post("/api/duplicates", json={"items":[ITEM,ITEM]}).json["duplicate"]
    row = save(client, ITEM)[0]
    assert client.post("/api/duplicates", json={"items":[ITEM]}).json["duplicate"]
    url = PATH + "/" + str(row["id"])
    client.delete(url)
    assert not client.post("/api/duplicates", json={"items":[ITEM]}).json["duplicate"]
    assert client.get("/api/recently-deleted").json["items"][0]["id"] == row["id"]
    assert client.post(url + "/restore").status_code == 200
    assert not client.get("/api/recently-deleted").json["items"]


def test_backup_is_signed_and_restores_links(client):
    wallet = create(client, "Cash", opening_centavos=100000)
    save(client, *[dict(ITEM, wallet_id=wallet, description="Coffee " + str(i) + "x"*160) for i in range(10)])
    for _ in range(6):
        save(client,*[dict(ITEM, wallet_id=wallet) for _ in range(10)])
    response = client.get("/api/backup")
    assert len(response.data) > 16384
    data = response.json
    save(client, ITEM)
    path = "/api/backup/restore"
    assert client.post(path, json=data).status_code == 422
    assert client.post(path, json=dict(data, signature="bad",confirm="RESTORE")).status_code == 422
    assert client.get(PATH).json["total"] == 71
    assert client.post(path, json=dict(data,confirm="RESTORE")).status_code == 200
    assert client.get(PATH).json["total"] == 70
    assert overview(client)["items"][0]["current"] == 99300


def test_backup_keeps_payments_and_allocations(client):
    from .test_payables import add, change, entry, TODAY

    wallet = create(client, "Bank", opening_centavos=100000)
    pid = add(client, frequency="monthly")
    change(client, pid, "allocate", wallet_id=wallet, amount_centavos=30000)
    change(client, pid, "pay", 201, wallet_id=wallet, amount_centavos=10000, date=TODAY)
    original = entry(client, pid)
    snapshot = client.get("/api/backup").json
    change(client, pid, "pay", 201, wallet_id=wallet, amount_centavos=40000, date=TODAY)
    assert client.post("/api/backup/restore", json=dict(snapshot,confirm="RESTORE")).status_code == 200
    assert entry(client, pid) == original
    assert overview(client)["allocated"] == 20000
    assert overview(client)["totals"]["total"] == 90000


def test_amount_range_filters_before_pagination_and_sums(client):
    cash = create(client, "Cash", opening_centavos=2000)
    move = dict(source_id=cash, occurred_on=ITEM["occurred_on"], description="Correction",
                recorded_centavos=2000, actual_centavos=1900)
    assert client.post("/api/movements", json=move).status_code == 201
    save(client, *[dict(ITEM, amount_centavos=n) for n in (99, 100, 200, 201)])
    url = PATH + "?include_moves=1&min_centavos=100&max_centavos=200"
    data = client.get(url + "&limit=1").json
    assert len(data["items"]) == 1
    assert data["total"] == 3
    assert data["sum_expense_centavos"] == 300
    assert client.get(url + "&type=adjustment").json["items"][0]["amount_centavos"] == -100
    assert client.get(url + "&category=food").json["total"] == 2
    assert client.get(PATH + "?max_centavos=0").json["total"] == 0
    for query in ["min_centavos=2&max_centavos=1", "min_centavos=-1", "max_centavos=1.5"]:
        assert client.get(PATH + "?" + query).status_code == 422


def test_duplicate_variations(client):
    original = dict(ITEM, description="Coffee House 12")
    def duplicate(*items):
        return client.post("/api/duplicates", json={"items":items}).json["duplicate"]
    typo = dict(original, description="Coffe House 12")
    assert duplicate(original, typo)
    save(client, original)
    assert duplicate(typo)
    assert duplicate(dict(original, description="ＣＯＦＦＥＥ-house   12!"))
    assert not duplicate(dict(original, description="Coffee House 13"))
    assert not duplicate(dict(typo, amount_centavos=200))
    assert not duplicate(dict(typo, category="general"))
