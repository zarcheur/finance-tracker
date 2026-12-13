from datetime import UTC, date, datetime

from flask import current_app
from sqlalchemy import CheckConstraint, DateTime, Text, event
from sqlalchemy.orm import Mapper, Mapped, ORMExecuteState, mapped_column, with_loader_criteria
from sqlalchemy.engine import Connection

from .categories import CATEGORIES
from .extensions import db


def utc_now() -> datetime:
    return datetime.now(UTC)


def today() -> date:
    return datetime.now(current_app.config["TIMEZONE"]).date()


class Transaction(db.Model):
    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint("amount_centavos > 0"),
        CheckConstraint("type IN ('income', 'expense')"),
        CheckConstraint("length(description) BETWEEN 1 AND 200"),
        CheckConstraint("confidence BETWEEN 0 AND 1"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    occurred_on: Mapped[date] = mapped_column(index=True)
    type: Mapped[str] = mapped_column(Text)
    amount_centavos: Mapped[int]
    category: Mapped[str] = mapped_column(Text)
    description: Mapped[str] = mapped_column(Text)
    raw_text: Mapped[str | None] = mapped_column(Text)
    confidence: Mapped[float | None] = mapped_column(db.REAL)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


@event.listens_for(Transaction, "before_insert")
@event.listens_for(Transaction, "before_update")
def validate(mapper: Mapper, connection: Connection, row: Transaction) -> None:
    if type(row.amount_centavos) is not int or row.amount_centavos <= 0:
        raise ValueError("Expected positive integer centavos")
    if type(row.occurred_on) is not date or row.occurred_on > today():
        raise ValueError("Invalid transaction date")
    category = CATEGORIES.get(row.category)
    if not category or category.kind not in ("both", row.type):
        raise ValueError("Invalid transaction category")
    if not isinstance(row.description, str) or not 1 <= len(row.description.strip()) <= 200:
        raise ValueError("Invalid description")
    row.description = row.description.strip()


@event.listens_for(db.session, "do_orm_execute")
def exclude_deleted(state: ORMExecuteState) -> None:
    if state.is_select:
        state.statement = state.statement.options(
            with_loader_criteria(Transaction, Transaction.deleted_at.is_(None), include_aliases=True)
        )


class SyncReceipt(db.Model):
    """Committed atomically with a create request, including across worker retries."""

    __tablename__ = "sync_receipts"
    key: Mapped[str] = mapped_column(db.String(36), primary_key=True)
    digest: Mapped[str] = mapped_column(db.String(64))
    transaction_ids: Mapped[list[int]] = mapped_column(db.JSON)
