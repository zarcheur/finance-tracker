"""Owner-only session registry. Security records never enter ledger backups."""
import hashlib
import secrets
from time import time

from flask import Blueprint, current_app, g, jsonify, request, session
from sqlalchemy import and_, delete, insert, or_, select, update

from .extensions import db
from .ownership import firebase_owner
from .security import error

access = Blueprint("access", __name__, url_prefix="/api/security")
TRUST_SECONDS = 30 * 86400
COOKIE = "ft_browser"
TIMEOUTS = (0, 60, 300, 900, 1800)


def owner_column():
    return db.Column("owner_id", db.String(64), nullable=False, index=True)


sessions = db.Table("app_sessions", owner_column(),
    db.Column("id", db.String(64), primary_key=True),
    db.Column("device", db.String(64), nullable=False),
    db.Column("label", db.String(80), nullable=False),
    db.Column("started", db.BigInteger, nullable=False),
    db.Column("active", db.BigInteger, nullable=False),
    db.Column("expires", db.BigInteger, nullable=False),
    db.Column("idle", db.Integer, nullable=False))
devices = db.Table("trusted_browsers", owner_column(),
    db.Column("id", db.String(64), primary_key=True),
    db.Column("label", db.String(80), nullable=False),
    db.Column("until", db.BigInteger, nullable=False))
events = db.Table("security_events", owner_column(),
    db.Column("id", db.Integer, primary_key=True),
    db.Column("at", db.BigInteger, nullable=False),
    db.Column("label", db.String(80), nullable=False),
    db.Column("event", db.String(128), nullable=False))


def label():
    ua = request.user_agent.string
    browser = next((name for key, name in (
        ("Edg", "Edge"), ("OPR/", "Opera"), ("Firefox", "Firefox"), ("FxiOS", "Firefox"),
        ("Chrome", "Chrome"), ("CriOS", "Chrome"), ("Safari", "Safari")) if key in ua), "Browser")
    platform = next((name for name in ("iPhone", "iPad", "Android", "Windows", "Macintosh", "Linux")
                     if name in ua), "Device")
    return f"{platform} · {browser}"


def owner():
    return firebase_owner(session["project"], session["owner"])


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def owned(table):
    return table.c.owner_id == owner()


def live(now):
    c = sessions.c
    return and_(owned(sessions), c.expires > now, or_(c.idle == 0, c.active + c.idle > now))


def record(conn, event, device=None):
    conn.execute(insert(events).values(owner_id=owner(), at=int(time()), label=device or label(), event=event))


def create_session(previous, timeout):
    now = session["signed_in"]
    token = secrets.token_urlsafe(32)
    session["sid"] = token
    browser = request.cookies.get(COOKIE, "")
    with db.engine.begin() as conn:
        conn.execute(delete(sessions).where(owned(sessions), or_(sessions.c.expires <= now,
                     sessions.c.id == digest(previous))))
        conn.execute(delete(devices).where(owned(devices), devices.c.until <= now))
        conn.execute(delete(events).where(owned(events), events.c.at < now - TRUST_SECONDS))
        trusted = browser and conn.scalar(select(devices.c.id).where(owned(devices),
                               devices.c.id == digest(browser)))
        conn.execute(insert(sessions).values(owner_id=owner(), id=digest(token),
                     device=trusted or secrets.token_hex(32), label=label(), started=now, active=now,
                     expires=session["expires"], idle=timeout))
        record(conn, "Signed in with " + ("Google" if session["provider"] == "google.com" else "password"))


def valid_session():
    if not session.get("sid"):
        return False
    if "access_row" not in g:
        g.access_now = int(time())
        # Independent connection keeps the ledger transaction's isolation level configurable.
        with db.engine.connect() as conn:
            g.access_row = conn.execute(select(sessions).where(
                live(g.access_now), sessions.c.id == digest(session["sid"]))).mappings().first()
    return g.access_row is not None


def remembered_until():
    """Bound optional write-only capture to this browser's existing trust period."""
    token = request.cookies.get(COOKIE)
    if not token or not valid_session() or digest(token) != g.access_row.device:
        return 0
    with db.engine.connect() as conn:
        return conn.scalar(select(devices.c.until).where(
            owned(devices), devices.c.id == g.access_row.device, devices.c.until > int(time()))) or 0


def end_session(reason):
    if current_app.config["FIREBASE_WEB"] and session.get("sid") and valid_session():
        with db.engine.begin() as conn:
            removed = conn.execute(delete(sessions).where(owned(sessions), sessions.c.id == g.access_row.id))
            if removed.rowcount:
                record(conn, reason)


@access.before_request
def firebase_only():
    if not current_app.config["FIREBASE_WEB"]:
        return error(404, "unavailable", "Firebase sign-in required.")


@access.get("/sessions")
def overview():
    now = int(time())
    with db.engine.connect() as conn:
        rows = conn.execute(select(sessions).where(live(now)).order_by(sessions.c.active.desc())).mappings()
        trusted = {row.id: row for row in conn.execute(select(devices).where(
            owned(devices), devices.c.until > now)).mappings()}
        items = [dict(id=r.id, label=r.label, started=r.started, active=r.active,
                      current=r.id == g.access_row.id, trusted=r.device in trusted) for r in rows]
        history = conn.execute(select(events.c.at, events.c.label, events.c.event).where(
            owned(events), events.c.at >= now - TRUST_SECONDS).order_by(events.c.id.desc()).limit(30))
        return jsonify(items=items, idle=g.access_row.idle, events=[dict(row._mapping) for row in history],
                       trusted=[dict(id=d.id, label=d.label, until=d.until, current=d.id == g.access_row.device)
                                for d in trusted.values()])


@access.route("/presence", methods=["GET", "POST"])
def presence():
    if request.method == "POST":
        with db.engine.begin() as conn:
            now = int(time())
            conn.execute(update(sessions).where(live(now), sessions.c.id == g.access_row.id).values(active=now))
    return jsonify(idle=g.access_row.idle, expires=g.access_row.expires, remembered_until=remembered_until())


@access.post("/lock")
def lock():
    end_session("App locked")
    session.clear()
    return jsonify(ok=True)


@access.post("/manage")
def manage():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return error(400, "invalid", "Choose a security action.")
    action, target = data.get("action"), data.get("target")
    now = int(time())
    me = g.access_row
    response = jsonify(ok=True)
    with db.engine.begin() as conn:
        if action in ("revoke", "others", "password", "link"):
            scope = live(now)
            if action in ("revoke", "others"):
                scope = and_(scope, sessions.c.id != me.id)
            if action == "revoke":
                if not isinstance(target, str):
                    return error(400, "invalid", "Choose a session.")
                scope = and_(scope, sessions.c.id == target)
            removed = conn.execute(delete(sessions).where(scope).returning(sessions.c.label, sessions.c.device)).all()
            if action == "revoke" and not removed:
                return error(404, "gone", "Session already ended.")
            if action in ("password", "link"):
                conn.execute(delete(devices).where(owned(devices)))
                record(conn, "Password change reported" if action == "password" else "Google linking reported")
            else:
                conn.execute(delete(devices).where(owned(devices), devices.c.id.in_([r.device for r in removed])))
            for row in removed:
                record(conn, "Session revoked", row.label)
        elif action == "trust":
            token = secrets.token_urlsafe(32)
            key = digest(token)
            conn.execute(delete(devices).where(owned(devices), devices.c.id == me.device))
            conn.execute(insert(devices).values(id=key, owner_id=owner(), label=me.label, until=now+TRUST_SECONDS))
            conn.execute(update(sessions).where(owned(sessions), sessions.c.id == me.id).values(device=key))
            response.set_cookie(COOKIE, token, max_age=TRUST_SECONDS, httponly=True,
                                secure=current_app.config["SESSION_COOKIE_SECURE"], samesite="Lax")
            record(conn, "Browser remembered")
        elif action == "forget" and isinstance(target, str):
            result = conn.execute(delete(devices).where(owned(devices), devices.c.id == target))
            if not result.rowcount:
                return error(404, "gone", "Browser already forgotten.")
            if target == me.device:
                response.delete_cookie(COOKIE)
            record(conn, "Browser forgotten")
        elif action == "timeout" and type(target) is int and target in TIMEOUTS:
            conn.execute(update(sessions).where(owned(sessions), sessions.c.id == me.id).values(idle=target,active=now))
            record(conn, "Auto-lock interval changed")
        else:
            return error(400, "invalid", "Unknown security action.")
    if action in ("password", "link"):
        session.clear()
    return response
