from typing import NamedTuple


class Category(NamedTuple):
    label: str
    emoji: str
    kind: str
    color: str


CATEGORIES = {
    "food": Category("Food & Drinks", "🍔", "expense", "#f97316"),
    "transportation": Category("Transportation", "🚌", "expense", "#3b82f6"),
    "bills": Category("Bills & Load", "💡", "expense", "#eab308"),
    "shopping": Category("Shopping", "🛍️", "expense", "#ec4899"),
    "education": Category("School", "📚", "expense", "#8b5cf6"),
    "health": Category("Health", "💊", "expense", "#14b8a6"),
    "entertainment": Category("Fun", "🎮", "expense", "#f43f5e"),
    "allowance": Category("Allowance", "👪", "income", "#22c55e"),
    "salary": Category("Work & Side Income", "💼", "income", "#10b981"),
    "gift": Category("Gifts", "🎁", "income", "#84cc16"),
    "general": Category("Other", "🧾", "both", "#94a3b8"),
}
