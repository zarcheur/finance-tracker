from datetime import UTC, date, datetime

from flask import current_app
from .ownership import Owned
from sqlalchemy import CheckConstraint, DateTime, Text, event
from sqlalchemy.orm import Mapper, Mapped, ORMExecuteState, mapped_column, with_loader_criteria
from sqlalchemy.engine import Connection

from .categories import CATEGORIES
from .extensions import db


def utc_now() -> datetime:
    return datetime.now(UTC)


def today() -> date:
    return datetime.now(current_app.config["TIMEZONE"]).date()


class Transaction(Owned, db.Model):
    __tablename__ = "transactions"
    __table_args__ = (
        db.UniqueConstraint("owner_id", "id"),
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


class SyncReceipt(Owned, db.Model):
    """Committed atomically with a create request, including across worker retries."""

    __tablename__ = "sync_receipts"
    owner_id: Mapped[str] = mapped_column(db.String(64), primary_key=True)
    key: Mapped[str] = mapped_column(db.String(36), primary_key=True)
    digest: Mapped[str] = mapped_column(db.String(64))
    transaction_ids: Mapped[list[int]] = mapped_column(db.JSON)


class Wallet(Owned, db.Model):
    __tablename__ = "wallets"
    __table_args__ = (
        db.UniqueConstraint("owner_id", "id"),
        db.UniqueConstraint("owner_id", "name"),
        CheckConstraint("length(trim(name)) > 0"),
        CheckConstraint("maintaining_centavos >= 0"),
        CheckConstraint("low_balance_centavos IS NULL OR low_balance_centavos >= 0"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(db.String(80))
    kind: Mapped[str] = mapped_column(db.String(32))
    icon: Mapped[str] = mapped_column(db.String(40))
    color: Mapped[str] = mapped_column(db.String(40))
    opening_centavos: Mapped[int] = mapped_column(db.BigInteger)
    opening_date: Mapped[date]
    maintaining_centavos: Mapped[int] = mapped_column(db.BigInteger, default=0)
    low_balance_centavos: Mapped[int | None] = mapped_column(db.BigInteger)
    is_savings: Mapped[bool] = mapped_column(default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WalletAssignment(Owned, db.Model):
    """A missing assignment means Unassigned, including every legacy row."""

    __tablename__ = "wallet_assignments"
    __table_args__ = (
        db.ForeignKeyConstraint(["owner_id", "transaction_id"], ["transactions.owner_id", "transactions.id"]),
        db.ForeignKeyConstraint(["owner_id", "wallet_id"], ["wallets.owner_id", "wallets.id"]),
    )
    transaction_id: Mapped[int] = mapped_column(primary_key=True)
    wallet_id: Mapped[int] = mapped_column(index=True)
    # Historical rows already included in the opening snapshot remain visible.
    included_in_opening: Mapped[bool] = mapped_column(default=False)


class WalletProfile(Owned, db.Model):
    """Aliases and default wallet selection within a ledger."""
    __tablename__ = "wallet_profiles"
    __table_args__ = (
        db.UniqueConstraint("owner_id", "default_slot"),
        db.ForeignKeyConstraint(["owner_id", "wallet_id"], ["wallets.owner_id", "wallets.id"]),
    )
    wallet_id: Mapped[int] = mapped_column(primary_key=True)
    aliases: Mapped[list[str]] = mapped_column(db.JSON, default=list)
    restricted: Mapped[bool] = mapped_column(default=False)
    # A unique nullable slot allows one default per owner.
    default_slot: Mapped[int | None]


class Movement(Owned, db.Model):
    """One atomic transfer or a signed correction (no target)."""
    __tablename__ = "wallet_movements"
    __table_args__ = (
        db.UniqueConstraint("owner_id", "id"),
        db.UniqueConstraint("owner_id", "request_key"),
        db.ForeignKeyConstraint(["owner_id", "source_id"], ["wallets.owner_id", "wallets.id"]),
        db.ForeignKeyConstraint(["owner_id", "target_id"], ["wallets.owner_id", "wallets.id"]),
        db.ForeignKeyConstraint(["owner_id", "fee_id"], ["transactions.owner_id", "transactions.id"]),
        CheckConstraint("target_id IS NULL OR (target_id <> source_id AND amount_centavos > 0)"),
        CheckConstraint("amount_centavos <> 0"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[int] = mapped_column(index=True)
    target_id: Mapped[int | None] = mapped_column(index=True)
    amount_centavos: Mapped[int] = mapped_column(db.BigInteger)
    fee_id: Mapped[int | None] = mapped_column(unique=True)
    occurred_on: Mapped[date] = mapped_column(index=True)
    description: Mapped[str] = mapped_column(db.String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    request_key: Mapped[str | None] = mapped_column(db.String(36))
    digest: Mapped[str | None] = mapped_column(db.String(64))


class Payable(Owned, db.Model):
    __tablename__ = "payables"
    __table_args__ = (
        db.UniqueConstraint("owner_id", "id"),
        db.ForeignKeyConstraint(["owner_id", "previous_id"], ["payables.owner_id", "payables.id"]),
        CheckConstraint("amount_centavos > 0"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(db.String(80))
    payee: Mapped[str] = mapped_column(db.String(100), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    category: Mapped[str] = mapped_column(db.String(32))
    kind: Mapped[str] = mapped_column(db.String(12))
    amount_centavos: Mapped[int]
    due: Mapped[date] = mapped_column(index=True)
    frequency: Mapped[str] = mapped_column(db.String(12), default="once")
    end_on: Mapped[date | None]
    anchor: Mapped[int]
    previous_id: Mapped[int | None] = mapped_column(unique=True)
    cancelled: Mapped[bool] = mapped_column(default=False)
    version: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": version}


class Allocation(Owned, db.Model):
    __tablename__ = "allocations"
    __table_args__ = (
        db.ForeignKeyConstraint(["owner_id", "payable_id"], ["payables.owner_id", "payables.id"]),
        db.ForeignKeyConstraint(["owner_id", "wallet_id"], ["wallets.owner_id", "wallets.id"]),
        CheckConstraint("amount_centavos > 0"),
    )
    payable_id: Mapped[int] = mapped_column(primary_key=True)
    wallet_id: Mapped[int] = mapped_column(primary_key=True, index=True)
    amount_centavos: Mapped[int]


class Payment(Owned, db.Model):
    __tablename__ = "payments"
    __table_args__ = (
        db.UniqueConstraint("owner_id", "id"),
        db.ForeignKeyConstraint(["owner_id", "payable_id"], ["payables.owner_id", "payables.id"]),
        db.ForeignKeyConstraint(["owner_id", "wallet_id"], ["wallets.owner_id", "wallets.id"]),
        db.ForeignKeyConstraint(["owner_id", "expense_id"], ["transactions.owner_id", "transactions.id"]),
        db.ForeignKeyConstraint(["owner_id", "principal_id"], ["wallet_movements.owner_id", "wallet_movements.id"]),
        CheckConstraint("amount_centavos > 0 AND charges >= 0"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    payable_id: Mapped[int] = mapped_column(index=True)
    wallet_id: Mapped[int] = mapped_column()
    amount_centavos: Mapped[int]
    charges: Mapped[int]
    occurred_on: Mapped[date]
    expense_id: Mapped[int | None] = mapped_column(unique=True)
    principal_id: Mapped[int | None] = mapped_column(unique=True)
    reversed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
