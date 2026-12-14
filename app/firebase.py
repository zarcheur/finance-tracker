"""Firebase ID token exchange for the private, single-owner ledger."""
from time import time

import jwt
from flask import current_app, jsonify, request, session

from .security import csrf_token, error

# Only Google's Secure Token keys. Never select a key URL from a caller's token.
keys = jwt.PyJWKClient(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
    timeout=5,
)


def verify(token: str, project: str) -> dict:
    header = jwt.get_unverified_header(token)
    if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str) or not header["kid"]:
        raise jwt.InvalidTokenError()
    key = keys.get_signing_key(header["kid"])
    return jwt.decode(
        token, key.key, algorithms=["RS256"], audience=project,
        issuer=f"https://securetoken.google.com/{project}",
        options={"strict_aud": True, "require": ["sub", "iat", "exp", "auth_time"]},
    )


def check_identity(token, max_age):
    if not isinstance(token, str) or not 1 <= len(token) <= 12000:
        return error(400, "invalid_request", "A Firebase ID token is required.")
    project = current_app.config["FIREBASE_WEB"]["projectId"]
    try:
        claims = verify(token, project)
    except jwt.PyJWKClientConnectionError:
        return error(503, "unavailable", "Sign-in is temporarily unavailable.")
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError):
        return error(401, "invalid_token", "Please sign in again.")
    provider = claims.get("firebase")
    now = int(time())
    if (type(claims["auth_time"]) is not int or not 0 <= now - claims["auth_time"] <= max_age
            or type(claims["exp"]) is not int or type(claims["iat"]) is not int
            or claims["auth_time"] > claims["iat"] or not isinstance(provider, dict)
            or provider.get("sign_in_provider") not in ("password", "google.com")
            or "tenant" in provider or claims["sub"] != current_app.config["FIREBASE_OWNER_UID"]):
        return error(403, "forbidden", "Access is restricted to the owner.")
    if claims.get("email_verified") is not True or not isinstance(claims.get("email"), str) or not claims["email"]:
        return error(403, "verify_email", "Verify your email before signing in.")
    return claims


def exchange():
    data = request.get_json(silent=True)
    claims = check_identity(data.get("idToken") if isinstance(data, dict) else None, 300)
    if not isinstance(claims, dict):
        return claims
    project = current_app.config["FIREBASE_WEB"]["projectId"]
    now = int(time())
    info = claims["firebase"]
    google = info["sign_in_provider"] == "google.com" or bool(info.get("identities", {}).get("google.com"))
    from .access import create_session, TIMEOUTS
    timeout = data.get("idle", 300)
    if type(timeout) is not int or timeout not in TIMEOUTS:
        return error(400, "invalid", "Invalid lock interval.")
    previous = session.get("sid", "")
    session.clear()
    session.update(email=claims["email"], google=google, provider=info["sign_in_provider"], signed_in=now)
    session.update(owner=claims["sub"], project=project, expires=min(now + 3600, claims["exp"]))
    create_session(previous, timeout)
    return jsonify(ok=True, csrf=csrf_token())


def require_confirmation():
    if not current_app.config["FIREBASE_WEB"] or request.endpoint not in {
        "api.export_csv", "api.backup", "api.restore_backup", "pages.confirm_identity", "access.manage"
    }:
        return None
    auth = request.authorization
    if not auth or auth.type != "bearer":
        return error(403, "confirm", "Confirm your identity before continuing.")
    claims = check_identity(auth.token, 90)
    if not isinstance(claims, dict):
        return claims
    if (claims["sub"] != session.get("owner") or claims["email"] != session.get("email")
            or claims["auth_time"] < session["signed_in"] - 5):
        return error(403, "confirm", "Use the signed-in owner account.")
    return None
