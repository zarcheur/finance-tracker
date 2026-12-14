import re
import secrets
from time import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from app import create_app, firebase

PROJECT = "demo-finance"
UID = "test-owner-only"
ISSUER = "https://securetoken.google.com/" + PROJECT
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture
def app(monkeypatch):
    for k, v in dict(APP_ENV="development", DATABASE_URL="sqlite:///:memory:",
                     AUTH_MODE="firebase", SECRET_KEY=secrets.token_hex(32), FIREBASE_OWNER_UID=UID,
                     FIREBASE_AUTH_DOMAIN=PROJECT+".firebaseapp.com", FIREBASE_PROJECT_ID=PROJECT,
                     FIREBASE_API_KEY="public-test", FIREBASE_APP_ID="test-app").items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv("APP_PASSWORD_HASH", raising=False)
    jwk = jwt.algorithms.RSAAlgorithm.to_jwk(KEY.public_key(), as_dict=True)
    monkeypatch.setattr(firebase.keys, "fetch_data", lambda: {"keys": [dict(jwk, kid="test")]})
    return create_app()


def token(**changes):
    now = int(time())
    claims = dict(sub=UID, iss=ISSUER, aud=PROJECT, iat=now, exp=now+3600, auth_time=now,
                  firebase={"sign_in_provider":"password"}, email="owner@example.com", email_verified=True)
    claims.update(changes)
    return jwt.encode(claims, KEY, algorithm="RS256", headers={"kid":"test"})


@pytest.fixture
def client(app):
    c = app.test_client()
    page = c.get("/login")
    assert page.status_code == 200 and UID not in page.text
    assert PROJECT in page.text and "Continue with Google" in page.text
    c.environ_base["HTTP_X_CSRF_TOKEN"] = re.search('name="csrf-token" content="([^"]+)"', page.text)[1]
    return c


@pytest.mark.parametrize("provider", ["google.com", "password"])
def test_owner_session(client, provider):
    raw = token(firebase={"sign_in_provider":provider})
    assert client.post("/login", json={"idToken":raw}).json["ok"]
    with client.session_transaction() as s:
        assert s["owner"] == UID and raw not in str(s)
        assert s["csrf_token"] != client.environ_base["HTTP_X_CSRF_TOKEN"]
        client.environ_base["HTTP_X_CSRF_TOKEN"] = s["csrf_token"]
    assert client.get("/").status_code == 200
    assert client.get("/api/transactions").status_code == 200
    assert client.post("/logout").status_code == 302
    assert client.get("/api/transactions").status_code == 401


@pytest.mark.parametrize("changes", [
    {"sub":"guest"}, {"iss":"wrong"}, {"aud":"other"}, {"exp":1}, {"iat":int(time())+300},
    {"auth_time":1}, {"email_verified":False}, {"firebase":{"sign_in_provider":"anonymous"}},
    {"firebase":{"sign_in_provider":"password","tenant":"other"}},
])
def test_reject(client, changes):
    assert client.post("/login", json={"idToken":token(**changes)}).status_code in (401, 403)
    assert client.get("/api/export.csv").status_code == 401
    assert client.get("/").status_code == 302


def test_untrusted_requests(client):
    wrong_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    claims = jwt.decode(token(), options={"verify_signature":False})
    for raw in ("invalid", jwt.encode(claims, wrong_key, algorithm="RS256", headers={"kid":"test"}),
                jwt.encode(claims, "x"*32, algorithm="HS256", headers={"kid":"test"})):
        assert client.post("/login", json={"idToken":raw}).status_code == 401
    assert client.post("/login", data={"password":"legacy"}).status_code == 400
    client.environ_base.pop("HTTP_X_CSRF_TOKEN")
    assert client.post("/login", json={"idToken":token()}).status_code == 403
    with client.session_transaction() as s:
        s["logged_in"] = True
    assert client.get("/api/sync-session").status_code == 401


def test_recheck_session(client, app):
    client.post("/login", json={"idToken":token()})
    app.config["FIREBASE_OWNER_UID"] = "replacement"
    assert client.get("/api/wallets").status_code == 401
    app.config["FIREBASE_OWNER_UID"] = UID
    with client.session_transaction() as s:
        s["expires"] = 1
    assert client.get("/api/wallets").status_code == 401


def test_missing_owner(app, monkeypatch):
    monkeypatch.setenv("FIREBASE_OWNER_UID", "")
    with pytest.raises(ValueError, match="Firebase"):
        create_app()


def sign_in(client, **changes):
    assert client.post("/login", json={"idToken":token(**changes)}).status_code == 200
    with client.session_transaction() as s:
        client.environ_base["HTTP_X_CSRF_TOKEN"] = s["csrf_token"]


def test_security_center(client):
    assert client.get("/security").location == "/login"
    sign_in(client, firebase={"sign_in_provider":"password","identities":{"google.com":["example"]}})
    page = client.get("/security/confirm")
    assert page.status_code == 200 and "owner@example.com" in page.text
    assert "Confirm with Google" in page.text and UID not in page.text
    assert page.headers["Cache-Control"] == "no-store"
    assert "identitytoolkit.googleapis.com" in page.headers["Content-Security-Policy"]
    assert "identitytoolkit.googleapis.com" not in client.get("/").headers["Content-Security-Policy"]
    home = client.get("/")
    assert "Security Center" in home.text and 'href="/security' not in home.text
    assert "frame-ancestors 'self'" in page.headers["Content-Security-Policy"]
    assert "frame-ancestors 'none'" in home.headers["Content-Security-Policy"]
    assert 'data-secure="password"' in home.text and 'data-secure="backup"' in home.text
    assert 'data-open' in client.get("/security").text


@pytest.mark.parametrize("path,method", [
    ("/api/export.csv","GET"), ("/api/backup","GET"),
    ("/api/backup/restore","POST"), ("/api/security/confirm","POST"),
])
def test_sensitive_action_requires_recent_owner(client, path, method):
    sign_in(client)
    assert client.open(path, method=method).status_code == 403
    for changes in [dict(sub="another"), dict(email="changed@example.com"), dict(email_verified=False),
                    dict(auth_time=int(time())-120)]:
        headers = {"Authorization":"Bearer " + token(**changes)}
        assert client.open(path, method=method, headers=headers).status_code == 403
    headers = {"Authorization":"Bearer " + token(firebase={"sign_in_provider":"google.com"})}
    if method == "POST":
        assert client.post(path, headers={**headers,"X-CSRF-Token":"wrong"}).status_code == 403
    if path.endswith("/restore"):
        snapshot = client.get("/api/backup", headers=headers).json
        assert client.post(path, headers=headers, json=dict(snapshot,confirm="RESTORE")).status_code == 200
    else:
        assert client.open(path, method=method, headers=headers).status_code in (200,204)
    assert client.get("/api/backup").status_code == 403


def test_link_refreshes_provider_status(client):
    response = client.post("/login", json={"idToken":token()})
    assert "Link Google" in client.get("/security").text
    linked = token(firebase={"sign_in_provider":"password","identities":{"google.com":["demo"]}})
    result = client.post("/login", headers={"X-CSRF-Token":response.json["csrf"]}, json={"idToken":linked})
    assert result.status_code == 200
    assert "Linked" in client.get("/security").text
