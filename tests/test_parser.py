from datetime import date

import pytest

from app.parser import parse_text

TODAY = date(2026, 12, 13)


@pytest.mark.parametrize("text,cents,kind,slug,day", [
    ("I received 500 pesos today from my parents", 50000, "income", "allowance", 13),
    ("I paid 25 pesos to parents", 2500, "expense", "general", 13),
    ("spent 150 on lunch", 15000, "expense", "food", 13),
    ("Jeep fare 13 pesos", 1300, "expense", "transportation", 13),
    ("got 200 from mom", 20000, "income", "allowance", 13),
    ("Mom gave me 1k for allowance", 100000, "income", "allowance", 13),
    ("bought a notebook for 85.50", 8550, "expense", "education", 13),
    ("Paid 1,250 for electricity bill", 125000, "expense", "bills", 13),
    ("Received salary 15,000", 1500000, "income", "salary", 13),
    ("Grab to school 180", 18000, "expense", "transportation", 13),
    ("Lunch 120 yesterday", 12000, "expense", "food", 12),
    ("paid 300 for the wifi last friday", 30000, "expense", "bills", 11),
    ("Sold my old keyboard for 800", 80000, "income", "general", 13),
    ("bought 2 notebooks for 100", 10000, "expense", "education", 13),
    ("Jollibee 189", 18900, "expense", "food", 13),
    ("nagbayad ako ng 25 sa jeep", 2500, "expense", "transportation", 13),
    ("binigyan ako ni mama ng 500", 50000, "income", "allowance", 13),
    ("spent 50", 5000, "expense", "general", 13),
    ("500", 50000, "unknown", "general", 13),
    ("paid me 300 for the logo design", 30000, "income", "general", 13),
    ("₱1,500.75 electricity", 150075, "expense", "bills", 13),
    ("Received two thousand five hundred from tita", 250000, "income", "gift", 13),
    ("I earned 3k from freelance work on dec 5", 300000, "income", "salary", 5),
    ("bought lunch for 150 at 12pm", 15000, "expense", "food", 13),
])
def test_golden(text: str, cents: int, kind: str, slug: str, day: int) -> None:
    result = parse_text(text, TODAY)
    assert not result.issues
    item, = result.items
    assert (item.amount_centavos, item.type, item.category) == (cents, kind, slug)
    assert item.occurred_on == date(2026, 12, day)
    assert item.description == item.segment == text
    if kind == "unknown":
        assert item.flags["type"]


def test_two() -> None:
    result = parse_text("bought coffee 95 and paid 20 for jeep", TODAY)
    assert not result.issues
    assert [(i.amount_centavos, i.type, i.category, i.occurred_on) for i in result.items] == [
        (9500, "expense", "food", TODAY), (2000, "expense", "transportation", TODAY)
    ]


@pytest.mark.parametrize("text", ["lunch", "", "a" * 600, "!!!", "🍕", "2 kg", "15:30", "#123"])
def test_missing(text: str) -> None:
    result = parse_text(text, TODAY)
    assert not result.items
    assert [issue.code for issue in result.issues] == ["no_amount"]


@pytest.mark.parametrize("when", ["tomorrow", "bukas", "next week", "2026-12-14"])
def test_future(when: str) -> None:
    result = parse_text("spent 100 on movie " + when, TODAY)
    item, = result.items
    assert (item.amount_centavos, item.type, item.category) == (10000, "expense", "entertainment")
    assert item.occurred_on == TODAY and item.flags["date"]
    assert [issue.code for issue in result.issues] == ["future_date"]


@pytest.mark.parametrize("text", ["99999999999", "0", "9" * 600, "10000000.005"])
def test_range(text: str) -> None:
    result = parse_text(text, TODAY)
    assert not result.items and result.issues[0].code == "amount_out_of_range"


@pytest.mark.parametrize("text,cents", [
    ("one hundred and twenty-five", 12500), ("1.5k", 150000),
    ("php 0.005", 1), ("2 pcs for 1.005", 101), ("for 25 or ₱30", 3000),
    ("no. 42 lunch p50", 5000), ("bought lunch and a drink for 150", 15000),
    ("nine hundred ninety nine thousand nine hundred ninety nine", 99999900),
])
def test_amount(text: str, cents: int) -> None:
    item, = parse_text(text, TODAY).items
    assert item.amount_centavos == cents


@pytest.mark.parametrize("when,expected", [
    ("last sunday", "2026-12-06"), ("sunday", "2026-12-13"), ("12/31", "2025-12-31"),
    ("5 dec", "2026-12-05"), ("December 5, 2026", "2026-12-05"), ("3 days ago", "2026-12-10"),
])
def test_date_sharing(when: str, expected: str) -> None:
    items = parse_text("lunch 50\ncoffee 30 " + when, TODAY).items
    assert [i.occurred_on.isoformat() for i in items] == [expected, expected]


def test_confidence() -> None:
    item, = parse_text("paid 10 or 20 for lunch and jeep", TODAY).items
    assert item.amount_centavos == 1000 and item.category == "food"
    assert item.confidence == 0.69
    assert item.flags == {"amount": True, "type": False, "category": True, "date": False}


def test_date_before_amount() -> None:
    item, = parse_text("5 dec 50", TODAY).items
    assert item.amount_centavos == 5000 and item.occurred_on == date(2026, 12, 5)
