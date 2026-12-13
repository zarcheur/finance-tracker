import os
import re
from datetime import timedelta
from zoneinfo import ZoneInfo

from dotenv import load_dotenv


def settings() -> dict[str, object]:
    load_dotenv()
    env = os.getenv("APP_ENV", "production")
    if env not in {"production", "development"}:
        raise ValueError("Invalid APP_ENV")
    production = env == "production"
    key = os.getenv("SECRET_KEY", "")
    if not re.fullmatch(r"(?:[a-fA-F0-9]{2}){32,}", key):
        raise ValueError("SECRET_KEY must contain at least 32 hex-encoded bytes")
    password_hash = os.getenv("APP_PASSWORD_HASH", "")
    if password_hash.count("$") != 2:
        raise ValueError("Set APP_PASSWORD_HASH to a Werkzeug password hash")
    url = os.getenv("DATABASE_URL", "")
    url = re.sub(r"^postgres(?:ql)?://", "postgresql+psycopg://", url)
    if production and not url.startswith("postgresql+psycopg://"):
        raise ValueError("Production requires a PostgreSQL DATABASE_URL")
    return {
        "APP_ENV": env,
        "SECRET_KEY": key,
        "APP_PASSWORD_HASH": password_hash,
        "TIMEZONE": ZoneInfo(os.getenv("TIMEZONE", "Asia/Manila")),
        "SQLALCHEMY_DATABASE_URI": url or "sqlite:///finance.db",
        "SQLALCHEMY_ENGINE_OPTIONS": {"hide_parameters": True, "pool_pre_ping": True},
        "SESSION_COOKIE_HTTPONLY": True,
        "SESSION_COOKIE_SAMESITE": "Lax",
        "SESSION_COOKIE_SECURE": production,
        "PERMANENT_SESSION_LIFETIME": timedelta(days=30),
        "MAX_CONTENT_LENGTH": 16 * 1024,
    }
