"""Wallet balance calculations. All amounts are integer centavos."""
from dataclasses import dataclass

from .extensions import db
from .models import Transaction, Wallet, WalletAssignment, Movement, WalletProfile, Allocation

@dataclass(frozen=True)
class WalletBalance:
    current: int
    maintaining: int = 0
    savings: bool = False
    restricted: bool = False
    allocated: int = 0

    def __post_init__(self) -> None:
        if type(self.current) is not int or type(self.maintaining) is not int:
            raise TypeError("Use integer centavos for wallet balances.")
        if self.maintaining < 0:
            raise ValueError("The maintaining balance cannot be negative.")

    @property
    def reserved(self) -> int:
        return min(max(0, self.current), self.maintaining)

    @property
    def shortfall(self) -> int:
        return max(0, self.maintaining - self.current)

    @property
    def available(self) -> int:
        return 0 if self.savings or self.restricted else max(0, self.current - self.maintaining - self.allocated)

    def after_debit(self, amount: int, fee: int = 0) -> "WalletBalance":
        if type(amount) is not int or type(fee) is not int:
            raise TypeError("Use integer centavos for amounts and fees.")
        if amount <= 0 or fee < 0:
            raise ValueError("Enter a positive amount and a nonnegative fee.")
        return WalletBalance(self.current - amount - fee, self.maintaining, self.savings, self.restricted, self.allocated)


def balances_for(wallets, profiles):
    """Aggregate each ledger once, even when displaying many wallets on Neon."""
    changes = {w.id: 0 for w in wallets}
    if not changes:
        return {}
    signed = db.case((Transaction.type == "income", Transaction.amount_centavos),
                     else_=-Transaction.amount_centavos)
    link = WalletAssignment
    query = (db.select(link.wallet_id, db.func.sum(signed)).select_from(Transaction)
             .join(link, link.transaction_id == Transaction.id)
             .join(Wallet, Wallet.id == link.wallet_id)
             .where(link.wallet_id.in_(changes.keys()), link.included_in_opening.is_(False),
                    Transaction.occurred_on >= Wallet.opening_date)
             .group_by(link.wallet_id))
    for wid, delta in db.session.execute(query):
        changes[wid] += int(delta)
    # Movement dates are validated against both opening dates on every write.
    outgoing = db.case((Movement.target_id.is_(None), Movement.amount_centavos),
                       else_=-Movement.amount_centavos)
    for column, value in [(Movement.source_id, outgoing), (Movement.target_id, Movement.amount_centavos)]:
        stmt = (db.select(column, db.func.sum(value))
                .where(Movement.deleted_at.is_(None), column.in_(changes.keys())).group_by(column))
        for wid, delta in db.session.execute(stmt):
            # PostgreSQL returns Decimal for SUM(bigint). No fractional centavos exist.
            changes[wid] += int(delta)
    allocated = dict(db.session.execute(db.select(Allocation.wallet_id, db.func.sum(Allocation.amount_centavos))
                                        .group_by(Allocation.wallet_id)).all())
    return {w.id: WalletBalance(w.opening_centavos + changes[w.id], w.maintaining_centavos,
                                w.is_savings, bool(profiles.get(w.id) and profiles[w.id].restricted),
                                int(allocated.get(w.id, 0)))
            for w in wallets}


def balance_for(wallet: Wallet) -> WalletBalance:
    profile = db.session.get(WalletProfile, wallet.id)
    return balances_for([wallet], {wallet.id: profile})[wallet.id]
