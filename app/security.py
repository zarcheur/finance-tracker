import hmac
import logging
import secrets
from threading import Lock
from time import monotonic, time

from flask import Flask, Response, current_app, g, jsonify, request, session
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; "
    "form-action 'self'; frame-ancestors 'none'"
)


class LoginThrottle:
    def __init__(self) -> None:
        self.failures: dict[str, list[float]] = {}
        self.lock = Lock()

    def verify(self, ip: str, password: str) -> int:
        # Serialize checks so concurrent requests cannot bypass the fifth failure.
        with self.lock:
            now = monotonic()
            for address, times in list(self.failures.items()):
                recent = [t for t in times if now - t < 900]
                if recent:
                    self.failures[address] = recent
                else:
                    del self.failures[address]
            if len(self.failures.get(ip, [])) >= 5:
                return 429
            if check_password_hash(current_app.config["APP_PASSWORD_HASH"], password):
                return 200
            self.failures.setdefault(ip, []).append(now)
            return 401


def csrf_token() -> str:
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_urlsafe(32)
    return session["csrf_token"]


def is_api() -> bool:
    return request.path == "/api" or request.path.startswith("/api/")


def error(status: int, code: str, message: str) -> Response:
    response = jsonify(error={"code": code, "message": message})
    response.status_code = status
    return response


def authenticated() -> bool:
    web = current_app.config["FIREBASE_WEB"]
    if not web:
        return session.get("logged_in") is True
    from .access import valid_session
    return (session.get("owner") == current_app.config["FIREBASE_OWNER_UID"]
            and session.get("project") == web["projectId"]
            and session.get("expires", 0) > time() and valid_session())


def protect() -> Response | None:
    g.started = monotonic()
    if is_api() and not authenticated():
        return error(401, "unauthorized", "Login required.")
    if is_api() and "X-Ledger-Scope" in request.headers:
        from .offline import ledger_key
        if request.headers["X-Ledger-Scope"] != ledger_key().public["scope"]:
            return error(403, "scope", "Account changed. Reopen the tracker.")
    if request.method in {"POST", "PATCH", "DELETE"}:
        token = request.headers.get("X-CSRF-Token")
        if not token and not is_api():
            token = request.form.get("csrf_token")
        expected = session.get("csrf_token")
        if not expected or not token or not hmac.compare_digest(expected.encode(), token.encode()):
            return error(403, "csrf", "Invalid CSRF token.")
    return None


def secure(response: Response) -> Response:
    headers = response.headers
    headers["Content-Security-Policy"] = CSP
    web = current_app.config["FIREBASE_WEB"]
    if web and request.endpoint in {"pages.login", "pages.security_center"} and response.mimetype == "text/html":
        domain = "https://" + web["authDomain"]
        headers["Content-Security-Policy"] = (
            CSP.replace("script-src 'self'", "script-src 'self' https://apis.google.com")
            .replace("connect-src 'self'", "connect-src 'self' https://identitytoolkit.googleapis.com "
                     "https://securetoken.googleapis.com https://apis.google.com " + domain)
            + "; frame-src " + domain
        )
    if request.endpoint == "pages.security_center" and response.mimetype == "text/html":
        headers["Content-Security-Policy"] = headers["Content-Security-Policy"].replace(
            "frame-ancestors 'none'", "frame-ancestors 'self'")
    headers["X-Content-Type-Options"] = "nosniff"
    headers["Referrer-Policy"] = "no-referrer"
    if current_app.config["APP_ENV"] == "production":
        headers["Strict-Transport-Security"] = "max-age=31536000"
    if response.mimetype == "text/html" or is_api() or request.endpoint == "pages.login":
        headers["Cache-Control"] = "no-store"
    current_app.logger.info(
        "%s %s %d %.3fs", request.method, request.path, response.status_code,
        monotonic() - g.started,
    )
    return response


def handle_error(exc: Exception) -> Response:
    if isinstance(exc, HTTPException) and exc.code and exc.code < 500:
        return error(exc.code, exc.name.lower().replace(" ", "_"), exc.name)
    return error(500, "internal_error", "Something went wrong.")


def init_security(app: Flask) -> None:
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)
    app.extensions["login_throttle"] = LoginThrottle()
    app.jinja_env.globals["csrf_token"] = csrf_token
    app.before_request(protect)
    app.after_request(secure)
    app.register_error_handler(Exception, handle_error)
    # Werkzeug access logs include the query string.
    logging.getLogger("werkzeug").setLevel(logging.WARNING)
