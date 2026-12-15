from flask import Flask
from sqlalchemy import inspect, or_, select

from .access import access as access_blueprint
from .config import settings
from .extensions import db
from .firebase import require_confirmation
from .ownership import owner_id
from .routes.api import api
from .routes import wallet, payables, reports, backup  # Register ledger endpoints on the API blueprint.
from .routes.pages import pages
from .security import init_security


def create_app(*, initialize_tables: bool = True) -> Flask:
    app = Flask(__name__)
    app.config.from_mapping(settings())
    db.init_app(app)
    init_security(app)
    app.before_request(require_confirmation)
    app.register_blueprint(access_blueprint)
    app.register_blueprint(pages)
    app.register_blueprint(api)
    if initialize_tables:
        with app.app_context():
            schema = inspect(db.engine)
            existing = set(schema.get_table_names()) & set(db.metadata.tables)
            for name in existing:
                columns = {c["name"]: c for c in schema.get_columns(name)}
                if "owner_id" not in columns or columns["owner_id"]["nullable"]:
                    raise RuntimeError("Legacy ledger detected. Run the owner migration into an empty database.")
            if app.config["APP_ENV"] == "production":
                verify_ledger_owner(db.engine, existing, owner_id())
            db.create_all()
    return app


def verify_ledger_owner(engine, existing, owner):
    """Stop a mistaken cutover before serving an apparently empty ledger."""
    tables = [table for table in backup.TABLES if table.name in existing]
    if not tables:
        return
    populated = or_(*(select(1).select_from(t).exists() for t in tables))
    matches = or_(*(select(1).where(t.c.owner_id == owner).exists() for t in tables))
    with engine.connect() as connection:
        if connection.scalar(select(populated & ~matches)):
            raise RuntimeError(
                "Configured owner does not match the existing ledger. "
                "Check DATABASE_URL, AUTH_MODE, FIREBASE_PROJECT_ID and FIREBASE_OWNER_UID."
            )
