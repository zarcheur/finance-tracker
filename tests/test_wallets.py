import pytest

from app.wallets import WalletBalance


def test_maintaining_balance_only_reduces_available_cash() -> None:
    bank = WalletBalance(1_500_000, 300_000)
    assert bank.current == 1_500_000
    assert bank.reserved == 300_000
    assert bank.available == 1_200_000
    assert bank.shortfall == 0
    assert bank.after_debit(1_200_000).shortfall == 0
    assert bank.after_debit(1_200_000, fee=1).shortfall == 1


def test_wallet_shortfall_does_not_reserve_money_in_other_accounts() -> None:
    bank = WalletBalance(200_000, 300_000)
    cash = WalletBalance(150_000)
    savings = WalletBalance(1_000_000, 200_000, savings=True)
    assert bank.available == 0 and bank.reserved == 200_000
    assert bank.shortfall == 100_000
    assert savings.available == 0
    assert sum(w.available for w in (bank, cash, savings)) == 150_000
    assert sum(w.current for w in (bank, cash, savings)) == 1_350_000


def test_negative_balance_is_preserved() -> None:
    overdrawn = WalletBalance(100).after_debit(101)
    assert overdrawn.current == -1
    assert overdrawn.available == overdrawn.reserved == 0
    assert overdrawn.shortfall == 1


def test_invalid_reserve() -> None:
    with pytest.raises(ValueError):
        WalletBalance(100, -1)
    with pytest.raises(TypeError):
        WalletBalance(100, 0.5)
