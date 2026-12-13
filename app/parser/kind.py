from ..categories import CATEGORIES
from .lexicon import EXPENSE, INCOME

CUES = {
    phrase: weight * sign
    for group, sign in ((INCOME, 1), (EXPENSE, -1))
    for weight, phrases in group.items()
    for phrase in phrases
}


def classify(words: list[str], best_category: str) -> tuple[str, float]:
    income = expense = i = 0
    while i < len(words):
        pair = " ".join(words[i:i + 2])
        weight = CUES.get(pair, CUES.get(words[i], 0))
        i += 2 if pair in CUES else 1
        income += max(weight, 0)
        expense += max(-weight, 0)
    if abs(income - expense) < 2:
        kind = CATEGORIES[best_category].kind
        income += 2 if kind == "income" else 0
        expense += 2 if kind == "expense" else 0
    gap = abs(income - expense)
    if not gap or max(income, expense) < 2:
        return "unknown", 0.0
    return ("income" if income > expense else "expense",
            1.0 if gap >= 4 else 0.8 if gap >= 2 else 0.5)
