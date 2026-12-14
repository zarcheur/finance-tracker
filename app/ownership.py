"""The authenticated identity determines ledger scope, never request data."""
import hashlib

from flask import current_app, has_request_context, session
from sqlalchemy import String, event, inspect
from sqlalchemy.orm import Mapped, mapped_column, with_loader_criteria

from .extensions import db
from .security import authenticated


def firebase_owner(project: str, uid: str) -> str:
    if not project or not uid:
        raise ValueError("Both Firebase project and owner UID are required")
    return hashlib.sha256(f"firebase:{project}:{uid}".encode()).hexdigest()


def owner_id() -> str:
    web = current_app.config["FIREBASE_WEB"]
    if has_request_context() and not authenticated():
        raise PermissionError("A verified ledger session is required")
    if not web:
        return "local-password"
    # CLI imports run without a session and use the explicitly configured owner.
    uid = session["owner"] if has_request_context() else current_app.config["FIREBASE_OWNER_UID"]
    return firebase_owner(web["projectId"], uid)


class Owned:
    owner_id: Mapped[str] = mapped_column(String(64), index=True)


@event.listens_for(db.session, "do_orm_execute")
def scope_ledger(state):
    if state.is_orm_statement and (state.is_select or state.is_update or state.is_delete):
        owner = owner_id()
        state.statement = state.statement.options(
            with_loader_criteria(Owned, lambda row: row.owner_id == owner, include_aliases=True)
        )


@event.listens_for(db.session, "before_flush")
def enforce_owner(unit, context, instances):
    owner = owner_id()
    for row in unit.new | unit.dirty | unit.deleted:
        if not isinstance(row, Owned):
            continue
        if row in unit.new and row.owner_id is None:
            row.owner_id = owner
        if row.owner_id != owner or (row not in unit.new and inspect(row).attrs.owner_id.history.has_changes()):
            raise PermissionError("Ledger owner mismatch")
