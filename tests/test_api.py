import csv
import re
import secrets
from datetime import date
from io import StringIO
from pathlib import Path

import pytest
from flask import Flask
from flask.testing import FlaskClient
from werkzeug.security import generate_password_hash

from app import create_app, models
from app.money import to_centavos, to_pesos

PATH = "/api/transactions"
ITEM = dict(amount_centavos=10, type="expense", category="food",
            occurred_on="2026-12-13", description="Coffee")
PASSWORD = secrets.token_urlsafe()
HASH = generate_password_hash(PASSWORD, method="pbkdf2:sha256:1000")


@pytest.fixture
def app(monkeypatch: pytest.MonkeyPatch) -> Flask:
    for key, value in dict(APP_ENV="development", DATABASE_URL="sqlite:///:memory:",
                           APP_PASSWORD_HASH=HASH, SECRET_KEY=secrets.token_hex(32)).items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(models, "today", lambda: date(2026, 12, 13))
    return create_app()


@pytest.fixture
def client(app: Flask) -> FlaskClient:
    client = app.test_client()
    login = client.get("/login")
    token = re.search('name="csrf-token" content="([^"]+)"', login.text)[1]
    assert client.post("/login", data=dict(password=PASSWORD, csrf_token=token)).status_code == 302
    with client.session_transaction() as session:
        client.environ_base["HTTP_X_CSRF_TOKEN"] = session["csrf_token"]
    return client


def save(client: FlaskClient, *items: dict) -> list[dict]:
    response = client.post(PATH, json=dict(items=items))
    assert response.status_code == 201
    return response.json["items"]


@pytest.mark.parametrize("method,path", [
    ("POST", "/api/parse"), ("POST", PATH), ("GET", PATH), ("PATCH", PATH + "/1"),
    ("DELETE", PATH + "/1"), ("POST", PATH + "/1/restore"),
    ("GET", "/api/summary"), ("GET", "/api/export.csv"),
    ("GET", "/api/trend"), ("GET", "/api/daily"),
])
def test_security(app: Flask, client: FlaskClient, method: str, path: str) -> None:
    assert app.test_client().open(path, method=method).status_code == 401
    if method != "GET":
        client.environ_base.pop("HTTP_X_CSRF_TOKEN")
        assert client.open(path, method=method).status_code == 403


def test_parse(client: FlaskClient) -> None:
    result = client.post("/api/parse", json={"text": "spent 150 on lunch yesterday"})
    assert result.status_code == 200
    item, = result.json["items"]
    assert item["occurred_on"] == "2026-12-12" and item["amount_centavos"] == 15000
    assert not result.json["issues"]
    assert client.get(PATH).json["total"] == 0
    for text, code in [("lunch", "no_amount"), ("a"*501, "text_too_long")]:
        assert client.post("/api/parse", json=dict(text=text)).json["issues"][0]["code"] == code
    for text in [None, 42, " "]:
        assert client.post("/api/parse", json=dict(text=text)).status_code == 422
    assert client.post(PATH, data="{", content_type="application/json").status_code == 400


def test_lifecycle(client: FlaskClient) -> None:
    row, = save(client, dict(ITEM, raw_text="test", confidence=0.9))
    assert row.keys() == ITEM.keys() | {"id", "created_at"}
    url = f"{PATH}/{row['id']}"
    assert client.patch(url, json=dict(type="income")).status_code == 422
    edited = client.patch(url, json=dict(type="income", category="salary", description=" Pay "))
    assert edited.status_code == 200 and edited.json["description"] == "Pay"
    assert client.get(PATH).json["items"] == [edited.json]
    assert client.delete(url).json == dict(id=row["id"], deleted=True)
    assert client.get(PATH).json["total"] == 0
    assert client.get("/api/summary").json["balance_centavos"] == 0
    assert client.get("/api/summary").json["income_centavos"] == 0
    assert len(client.get("/api/export.csv").text.splitlines()) == 1
    assert client.patch(url, json=dict(description="edit")).status_code == 404
    assert client.post(url + "/restore").json == edited.json
    assert client.post(url + "/restore").status_code == 404
    assert client.get(PATH).json["items"] == [edited.json]


@pytest.mark.parametrize("bad", [
    dict(type="unknown"), dict(category="salary"), dict(category=[]), dict(type=None),
    dict(occurred_on="2026-12-14"), dict(occurred_on="20261212"), dict(occurred_on="2026-02-29"),
    dict(amount_centavos=True), dict(amount_centavos=1.5), dict(amount_centavos=0),
    dict(description=" "), dict(description="x"*201), dict(confidence=2), dict(raw_text=3),
    dict(id=1), dict(description="a\x00b"),
])
def test_atomic_validation(client: FlaskClient, bad: dict) -> None:
    response = client.post(PATH, json={"items": [ITEM, ITEM | bad]})
    assert response.status_code == 422
    assert set(response.json) == {"error"}
    assert response.json["error"].keys() == {"code", "message", "fields"}
    assert client.get(PATH).json["total"] == 0


@pytest.mark.parametrize("query", ["month=2026-1", "month=2026-13", "limit=201", "offset=-1",
                                   "type=unknown", "category=bad"])
def test_query_validation(client: FlaskClient, query: str) -> None:
    assert client.get(PATH + "?" + query).status_code == 422


def test_list(client: FlaskClient) -> None:
    rows = save(client, ITEM, dict(ITEM, description="50% coffee"),
                dict(ITEM, occurred_on="2026-12-01"), dict(ITEM, occurred_on="2026-11-30"))
    assert client.get(PATH).json["items"] == [rows[1], rows[0], rows[2]]
    page = client.get(PATH + "?limit=1&offset=1&type=expense&category=food&q=COFFEE")
    assert page.json == dict(items=[rows[0]], total=3, limit=1, offset=1,
                             sum_income_centavos=0, sum_expense_centavos=30)
    assert client.get(PATH + "?q=%25").json["items"] == [rows[1]]
    assert client.get(PATH + "?month=2026-11").json["items"] == rows[3:]


def test_summary(client: FlaskClient) -> None:
    save(client, ITEM, dict(ITEM, amount_centavos=20, category="bills"),
         dict(ITEM, occurred_on="2026-12-01", type="income", category="gift", amount_centavos=100),
         dict(ITEM, occurred_on="2026-11-30"), dict(ITEM, occurred_on="2025-12-31"))
    s = client.get("/api/summary").json
    assert (s["month"], s["balance_centavos"], s["net_centavos"]) == ("2026-12", 50, 70)
    assert s["income_centavos"] == 100 and s["expense_centavos"] == 30
    assert s["previous"] == dict(income_centavos=0, expense_centavos=10,
                                 by_category=[dict(category="food", expense_centavos=10)])
    assert s["by_category"] == [dict(category="bills", expense_centavos=20),
                                dict(category="food", expense_centavos=10)]
    assert len(s["daily"]) == 13 and s["daily"][-1]["expense_centavos"] == 30
    assert s["daily"][1] == dict(date="2026-12-02", income_centavos=0, expense_centavos=0)
    jan = client.get("/api/summary?month=2026-01").json
    assert jan["balance_centavos"] == 50 and jan["previous"]["expense_centavos"] == 10
    assert len(jan["daily"]) == 31 and jan["net_centavos"] == 0
    assert len(client.get("/api/summary?month=2024-02").json["daily"]) == 29


def test_csv(client: FlaskClient) -> None:
    save(client, *(dict(ITEM, description=c + 'test,"₱"') for c in "=+-@"),
         dict(ITEM, occurred_on="2026-11-01"))
    response = client.get("/api/export.csv?month=2026-12")
    assert response.mimetype == "text/csv"
    reader = csv.DictReader(StringIO(response.text))
    assert reader.fieldnames == ["date", "type", "amount", "category", "description"]
    rows = list(reader)
    assert [r["description"] for r in rows] == ["'" + c + 'test,"₱"' for c in "@-+="]
    assert all(r["amount"] == "0.10" for r in rows)
    assert len(list(csv.DictReader(StringIO(client.get("/api/export.csv").text)))) == 5


def test_money() -> None:
    assert to_centavos("1.005") == 101
    assert to_pesos(123456) == "1234.56"


def test_batch_limits(client: FlaskClient) -> None:
    for invalid in [[], [ITEM] * 11, [None], "invalid"]:
        assert client.post(PATH, json={"items": invalid}).status_code == 422
    assert len(save(client, *([ITEM] * 10))) == 10


def test_deleted_expense_excluded(client: FlaskClient) -> None:
    rows = save(client, ITEM, dict(ITEM, occurred_on="2026-11-30"))
    for row in rows:
        assert client.delete(f"{PATH}/{row['id']}").status_code == 200
    summary = client.get("/api/summary").json
    assert not summary["by_category"]
    assert summary["previous"]["expense_centavos"] == 0
    assert summary["daily"][-1]["expense_centavos"] == 0
    assert summary["balance_centavos"] == 0


def test_incompatible_filters_return_empty_list(client: FlaskClient) -> None:
    save(client, ITEM)
    result = client.get(PATH + "?type=income&category=food")
    assert result.status_code == 200
    assert result.json["items"] == [] and result.json["total"] == 0


@pytest.mark.parametrize("value", ["2026-12-14", "2026-02-29", "12/1", 1, None])
def test_invalid_default_date(client: FlaskClient, value: object) -> None:
    result = client.post("/api/parse", json=dict(text="coffee 25", default_date=value))
    assert result.status_code == 422 and "default_date" in result.json["error"]["fields"]


def test_default_date(client: FlaskClient) -> None:
    def dates(text: str) -> list[str]:
        response = client.post("/api/parse", json=dict(text=text, default_date="2026-11-02"))
        return [item["occurred_on"] for item in response.json["items"]]

    assert dates("coffee 25") == ["2026-11-02"]
    assert dates("coffee 25 today") == ["2026-12-13"]
    assert dates("coffee 25 and lunch 100 yesterday") == ["2026-12-12"] * 2
    assert dates("coffee 25 yesterday and lunch 100") == ["2026-12-12", "2026-11-02"]
    assert dates("coffee 25 tomorrow") == ["2026-12-13"]


def test_all_months_filtered_totals(client: FlaskClient) -> None:
    rows = save(client, ITEM, dict(ITEM, occurred_on="2026-11-01", amount_centavos=55),
                dict(ITEM, type="income", category="gift", amount_centavos=100),
                dict(ITEM, description="Lunch"))
    query = PATH + "?month=all&q=coffee&limit=1"
    page = client.get(query).json
    assert len(page["items"]) == 1 and page["total"] == 3
    assert (page["sum_income_centavos"], page["sum_expense_centavos"]) == (100, 65)
    client.delete(f"{PATH}/{rows[1]['id']}")
    filtered = client.get(query + "&type=expense").json
    assert (filtered["sum_income_centavos"], filtered["sum_expense_centavos"]) == (0, 10)
    empty = client.get(query + "&category=salary").json
    assert empty["sum_income_centavos"] == empty["sum_expense_centavos"] == 0


def test_previous_categories(client: FlaskClient) -> None:
    prior = dict(ITEM, occurred_on="2025-12-31")
    save(client, prior, prior, dict(prior, category="bills", amount_centavos=300),
         dict(prior, type="income", category="salary"), ITEM)
    previous = client.get("/api/summary?month=2026-01").json["previous"]
    assert previous["by_category"] == [
        dict(category="bills", expense_centavos=300), dict(category="food", expense_centavos=20)
    ]
    assert client.get("/api/summary").json["previous"]["by_category"] == []


def test_trend(client: FlaskClient) -> None:
    gone, *_ = save(client, ITEM, dict(ITEM, occurred_on="2025-12-31"),
                    dict(ITEM, occurred_on="2025-12-01"), dict(ITEM, occurred_on="2026-01-01",
                    type="income", category="salary"), dict(ITEM, occurred_on="2026-03-01"))
    client.delete(f"{PATH}/{gone['id']}")
    rows = client.get("/api/trend").json["items"]
    assert len(rows) == 6 and rows[-1] == dict(month="2026-12", income_centavos=0, expense_centavos=0)
    assert client.get("/api/trend?month=2026-02&months=3").json["items"] == [
        dict(month="2025-12", income_centavos=0, expense_centavos=20),
        dict(month="2026-01", income_centavos=10, expense_centavos=0),
        dict(month="2026-02", income_centavos=0, expense_centavos=0),
    ]
    for count in (1, 12):
        assert len(client.get(f"/api/trend?months={count}").json["items"]) == count


def test_daily(client: FlaskClient) -> None:
    gone, *_ = save(client, ITEM, ITEM, ITEM, dict(ITEM, type="income", category="salary"),
                    dict(ITEM, occurred_on="2026-12-10"), dict(ITEM, occurred_on="2026-12-09"))
    client.delete(f"{PATH}/{gone['id']}")
    assert client.get("/api/daily?from=2026-12-10&to=2026-12-13").json["items"] == [
        dict(date="2026-12-10", income_centavos=0, expense_centavos=10),
        dict(date="2026-12-13", income_centavos=10, expense_centavos=20),
    ]
    assert client.get("/api/daily?from=2026-12-11&to=2026-12-11").json == {"items": []}
    assert client.get("/api/daily?from=2025-01-01&to=2026-02-05").status_code == 200


@pytest.mark.parametrize("path", [
    "trend?months=0", "trend?months=13", "trend?months=1.5", "trend?month=2026-13",
    "trend?month=0001-01", "daily", "daily?from=2026-01-01",
    "daily?from=2025-01-01&to=2026-02-06", "daily?from=2026-01-02&to=2026-01-01",
    "daily?from=2026-02-29&to=2026-03-01",
])
def test_invalid_insight_ranges(client: FlaskClient, path: str) -> None:
    response = client.get("/api/" + path)
    assert response.status_code == 422 and response.json["error"]["fields"]


def test_sync_receipt(client: FlaskClient) -> None:
    headers = {"Idempotency-Key": "33333333-1111-4444-8888-cccccccccccc"}
    batch = {"items": [ITEM, ITEM]}
    first = client.post(PATH, json=batch, headers=headers)
    assert first.status_code == 201
    replay = client.post(PATH, json=batch, headers=headers)
    assert replay.status_code == 200 and replay.json == first.json
    assert client.get(PATH).json["total"] == 2
    assert client.post(PATH, json={"items": [ITEM]}, headers=headers).status_code == 422
    assert client.post(PATH, json=batch, headers={"Idempotency-Key": "bad"}).status_code == 422
    client.delete(f"{PATH}/{first.json['items'][0]['id']}")
    assert len(client.post(PATH, json=batch, headers=headers).json["items"]) == 1
    assert client.get(PATH).json["total"] == 1


def test_offline_shell(app: Flask, client: FlaskClient) -> None:
    anonymous = app.test_client()
    assert anonymous.get("/api/sync-session").status_code == 401
    assert client.get("/api/sync-session").status_code == 403
    scope = re.search(r'"scope": "([0-9a-f]{64})"', client.get("/").text)[1]
    session = client.get("/api/sync-session", headers={"X-Ledger-Scope": scope})
    assert session.json["csrf_token"] == client.environ_base["HTTP_X_CSRF_TOKEN"]
    assert session.cache_control.no_store
    shell = client.get("/offline")
    assert "quick-form" in shell.text and "csrf-token" not in shell.text
    assert shell.data == anonymous.get("/offline").data
    worker = client.get("/sw.js")
    assert "javascript" in worker.mimetype and worker.cache_control.no_cache
    assert anonymous.get("/").status_code == 302


def test_legacy_import(app: Flask, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    from scripts.import_sheet_csv import import_sheet

    source = tmp_path / "old.csv"
    source.write_text(
        "id,Date,Type,Amount,Category,Description\n"
        '1,11/02/2026,expense,"1,200.50",food,Private lunch\n'
        "2,11/02/2026,unknown,-20.015,salary,Private fare\n"
        "3,11/03/2026,,-20,food,Private tea\n"
        "4,11/03/2026,income,-21,salary,Private work\n"
        "5,11/02/2026,expense,1200.50,food,Private lunch\n"
        "6,invalid,expense,22,food,Private dinner\n"
        "7,11/03/2026,expense,invalid,food,Private meal\n", encoding="utf-8")
    with app.app_context():
        import_sheet(source, True)
        assert models.Transaction.query.count() == 0
        import_sheet(source, False)
        import_sheet(source, False)
        rows = models.Transaction.query.order_by(models.Transaction.id).all()
        assert [(r.amount_centavos, r.type, r.category) for r in rows] == [
            (120050, "expense", "food"), (2002, "expense", "general"),
            (2000, "expense", "food"), (2100, "income", "salary"),
        ]
        assert all(row.raw_text is None and row.confidence is None for row in rows)
        output = capsys.readouterr().out
        assert "Private" not in output
        assert "imported 4, skipped 3" in output and "imported 0, skipped 7" in output
        assert "Line 7: invalid date" in output and "Line 8: invalid amount" in output


def test_production_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.config import settings

    monkeypatch.setenv("SECRET_KEY", secrets.token_hex(32))
    monkeypatch.setenv("APP_PASSWORD_HASH", HASH)
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DATABASE_URL", "sqlite:///finance.db")
    with pytest.raises(ValueError, match="PostgreSQL"):
        settings()
    for scheme in ("postgres", "postgresql"):
        monkeypatch.setenv("DATABASE_URL", f"{scheme}://db.invalid/tracker?sslmode=require")
        config = settings()
        assert config["SQLALCHEMY_DATABASE_URI"] == "postgresql+psycopg://db.invalid/tracker?sslmode=require"
        assert config["SESSION_COOKIE_SECURE"] and config["SESSION_COOKIE_HTTPONLY"]


def test_wallet_upgrade_preserves_history(app: Flask, client: FlaskClient) -> None:
    from app.wallets import balance_for

    old, same_day, new = save(client, dict(ITEM, occurred_on="2026-12-12"), ITEM, ITEM)
    original = client.get(PATH).json
    with app.app_context():
        db = models.db
        # Simulate a v2 database without wallet tables in the isolated test database.
        models.WalletAssignment.__table__.drop(db.engine)
        models.Wallet.__table__.drop(db.engine)
        db.create_all()
        db.create_all()
        assert models.WalletAssignment.query.count() == 0
        wallet = models.Wallet(name="BDO", kind="bank", icon="bank", color="blue",
                               opening_centavos=10000, maintaining_centavos=3000,
                               opening_date=date(2026, 12, 13))
        db.session.add(wallet)
        db.session.flush()
        for row in (old, same_day, new):
            db.session.add(models.WalletAssignment(transaction_id=row["id"], wallet_id=wallet.id,
                                                  included_in_opening=row == same_day))
        db.session.commit()
        wallet_id = wallet.id
        assert balance_for(wallet).available == 6990
    assert client.get(PATH).json == original
    client.delete(f"{PATH}/{new['id']}")
    with app.app_context():
        wallet = models.db.session.get(models.Wallet, wallet_id)
        assert balance_for(wallet).available == 7000
