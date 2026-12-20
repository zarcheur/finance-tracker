from time import time

import pytest

from app import access
from .test_firebase import app, token
from .test_ownership import login

LIST = "/api/security/sessions"
MANAGE = "/api/security/manage"
PULSE = "/api/security/presence"


def manage(client, action, target=None):
    return client.post(MANAGE, json={"action": action, "target": target})


def test_remote_revocation(app):
    a, b, c = (login(app, "alice") for _ in range(3))
    with b.session_transaction() as s:
        b_id = access.digest(s["sid"])
    rows = a.get(LIST).json["items"]
    assert len(rows) == 3
    current = next(r["id"] for r in rows if r["current"])
    assert manage(a, "revoke", current).status_code == 404
    assert manage(a, "revoke", b_id).status_code == 200
    assert b.get("/api/transactions").status_code == 401
    assert b.get("/").location == "/login"
    assert c.get(PULSE).status_code == 200
    assert manage(a, "others").status_code == 200
    assert c.get(PULSE).status_code == 401
    assert len(a.get(LIST).json["items"]) == 1


def test_security_controls_require_confirmation(app):
    client = login(app, "alice")
    client.environ_base.pop("HTTP_AUTHORIZATION")
    for action in ["trust", "forget", "timeout", "revoke", "others", "password", "link"]:
        assert manage(client, action).status_code == 403
    client.environ_base["HTTP_AUTHORIZATION"] = "Bearer " + token(sub="alice", auth_time=int(time())-120)
    assert manage(client, "trust").status_code == 403
    client.environ_base["HTTP_AUTHORIZATION"] = "Bearer " + token(sub="alice")
    assert manage(client, "timeout", -1).status_code == 400
    client.environ_base.pop("HTTP_X_CSRF_TOKEN")
    assert manage(client, "trust").status_code == 403
    assert client.post("/api/security/lock").status_code == 403


@pytest.mark.parametrize("path", ["/logout", "/api/security/lock"])
def test_copied_cookie_invalid_after_session_ends(app, path):
    client = login(app, "alice")
    cookie = client.get_cookie("session")
    assert client.post(path).status_code in (200,302)
    client.set_cookie("session",cookie.value)
    assert client.get(PULSE).status_code == 401


def test_idle_deadline_is_server_enforced(app,monkeypatch):
    client = login(app, "alice")
    now = int(time())
    monkeypatch.setattr(access, "time", lambda:now)
    assert manage(client, "timeout", 60).status_code == 200
    now += 45
    assert client.post(PULSE).status_code == 200
    now += 50
    assert client.get(PULSE).status_code == 200
    now += 11
    assert client.post(PULSE).status_code == 401
    assert client.get("/api/wallets").status_code == 401


def test_trusted_browser_and_owner_separation(app):
    alice = login(app,"alice")
    assert manage(alice,"trust").status_code == 200
    browser = alice.get_cookie(access.COOKIE)
    assert browser.http_only
    before = alice.get(LIST).json
    assert before["items"][0]["trusted"]
    assert browser.value not in str(before)
    bob = login(app,"bob")
    assert not bob.get(LIST).json["trusted"]
    assert len(bob.get(LIST).json["items"]) == 1
    assert manage(bob,"revoke",before["items"][0]["id"]).status_code == 404
    assert manage(bob,"forget",before["trusted"][0]["id"]).status_code == 404
    app.config["FIREBASE_OWNER_UID"]="alice"
    assert alice.post("/logout").status_code == 302
    assert alice.get(LIST).status_code == 401
    alice.get("/login")
    with alice.session_transaction() as s:
        alice.environ_base["HTTP_X_CSRF_TOKEN"]=s["csrf_token"]
    r=alice.post("/login",json={"idToken":token(sub="alice")})
    alice.environ_base["HTTP_X_CSRF_TOKEN"]=r.json["csrf"]
    assert alice.get(LIST).json["trusted"][0]["current"]
    assert manage(alice,"forget",before["trusted"][0]["id"]).status_code == 200
    assert not alice.get(LIST).json["trusted"]


def test_activity_survives_restore_and_password_change(app):
    a,b = login(app,"alice"),login(app,"alice")
    backup=a.get("/api/backup").json
    assert not {"app_sessions","trusted_browsers","security_events"} & backup["snapshot"]["tables"].keys()
    assert a.post("/api/backup/restore",json=dict(backup,confirm="RESTORE")).status_code==200
    assert manage(a,"password").status_code==200
    assert a.get(PULSE).status_code==b.get(PULSE).status_code==401
    events={r["event"] for r in login(app,"alice").get(LIST).json["events"]}
    assert {"Password change reported","Backup downloaded","Ledger restored","Session revoked"} <= events


def test_locked_expense_trust_window(app):
    client = login(app, "alice")
    assert client.get(PULSE).json["remembered_until"] == 0
    assert manage(client, "trust").status_code == 200
    browser = client.get(LIST).json["trusted"][0]
    assert client.get(PULSE).json["remembered_until"] == browser["until"]
    assert f'data-remembered="{browser["until"]}"' in client.get("/").text
    assert str(browser["until"]) not in client.get("/offline").text
    assert manage(client, "forget", browser["id"]).status_code == 200
    assert client.get(PULSE).json["remembered_until"] == 0
    assert client.post("/api/security/lock").status_code == 200
    assert client.get(PULSE).status_code == 401
    assert client.get("/api/sync-session").status_code == 401
