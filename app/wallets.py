"""Wallet balance calculations. All amounts are integer centavos."""
from dataclasses import dataclass

from .extensions import db
from .models import Transaction, Wallet, WalletAssignment

@dataclass(frozen=True)
class WalletBalance:
    current: int
    maintaining: int = 0
    savings: bool = False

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
        return 0 if self.savings else max(0, self.current - self.maintaining)

    def after_debit(self, amount: int, fee: int = 0) -> "WalletBalance":
        if type(amount) is not int or type(fee) is not int:
            raise TypeError("Use integer centavos for amounts and fees.")
        if amount <= 0 or fee < 0:
            raise ValueError("Enter a positive amount and a nonnegative fee.")
        return WalletBalance(self.current - amount - fee, self.maintaining, self.savings)


def balance_for(wallet: "Wallet") -> WalletBalance:
    """Calculate the balance from the opening snapshot and active entries."""
    signed = db.case((Transaction.type == "income", Transaction.amount_centavos),
                     else_=-Transaction.amount_centavos)
    query = (db.select(db.func.sum(signed)).select_from(Transaction)
             .join(WalletAssignment, WalletAssignment.transaction_id == Transaction.id)
             .where(WalletAssignment.wallet_id == wallet.id,
                    WalletAssignment.included_in_opening.is_(False),
                    Transaction.occurred_on >= wallet.opening_date))
    delta = db.session.scalar(query) or 0
    return WalletBalance(wallet.opening_centavos + delta, wallet.maintaining_centavos,
                         wallet.is_savings)
