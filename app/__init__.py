from flask import Flask

from .config import settings
from .extensions import db
from .routes.api import api
from .routes import wallet, payables, reports, backup  # Register ledger endpoints on the API blueprint.
from .routes.pages import pages
from .security import init_security


def create_app(*, initialize_tables: bool = True) -> Flask:
    app = Flask(__name__)
    app.config.from_mapping(settings())
    db.init_app(app)
    init_security(app)
    app.register_blueprint(pages)
    app.register_blueprint(api)
    if initialize_tables:
        with app.app_context():
            db.create_all()
    return app
