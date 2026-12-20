from flask import (
    Blueprint, Response, current_app, make_response, redirect, render_template,
    request, session, url_for,
)

from ..access import remembered_until
from ..categories import CATEGORIES
from ..security import authenticated, csrf_token
from ..firebase import exchange
from ..offline import ledger_key
from .preferences import account_preferences

pages = Blueprint("pages", __name__)


@pages.get("/")
def home() -> Response:
    if not authenticated():
        return redirect(url_for("pages.login"))
    return make_response(render_template("index.html", ledger=ledger_key(), shared=account_preferences(),
        remembered_until=remembered_until() if current_app.config["FIREBASE_WEB"] else 0, categories=CATEGORIES))


@pages.route("/login", methods=["GET", "POST"])
def login() -> Response:
    if current_app.config["FIREBASE_WEB"]:
        if request.method == "POST":
            return exchange()
        return make_response(render_template("firebase_login.html", web=current_app.config["FIREBASE_WEB"]))
    if request.method == "GET":
        return make_response(render_template("login.html"))
    throttle = current_app.extensions["login_throttle"]
    status = throttle.verify(request.remote_addr or "", request.form.get("password", ""))
    if status != 200:
        message = "Incorrect password." if status == 401 else "Too many attempts. Try again later."
        return make_response(render_template("login.html", error=message), status)
    session.clear()
    session.permanent = True
    session["logged_in"] = True
    csrf_token()
    return redirect(url_for("pages.home"))


@pages.get("/security")
def settings_shortcut():
    if not authenticated():
        return redirect("/login")
    return make_response(render_template("index.html", ledger=ledger_key(), shared=account_preferences(),
        remembered_until=remembered_until() if current_app.config["FIREBASE_WEB"] else 0, categories=CATEGORIES, show_settings=True))


@pages.get("/security/confirm")
def security_center():
    web = current_app.config["FIREBASE_WEB"]
    if not web:
        return redirect("/")
    if not authenticated() or not session.get("email"):
        return Response(status=401)
    return make_response(render_template("security.html", web=web))


@pages.post("/api/security/confirm")
def confirm_identity():
    if not current_app.config["FIREBASE_WEB"]:
        return Response(status=404)
    return Response(status=204)


@pages.post("/logout")
def logout() -> Response:
    from ..access import end_session
    if authenticated():
        end_session("Signed out")
    session.clear()
    return redirect(url_for("pages.login"))


@pages.get("/healthz")
def healthz() -> Response:
    return Response("ok", mimetype="text/plain")


@pages.get("/offline")
def offline() -> Response:
    # This page is safe to cache. It never contains user data or a session token.
    return make_response(render_template("offline.html", offline_shell=True, categories=CATEGORIES))


@pages.get("/sw.js")
def service_worker() -> Response:
    response = current_app.send_static_file("sw.js")
    response.headers["Cache-Control"] = "no-cache"
    return response
