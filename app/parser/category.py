import re
from collections import Counter

from ..categories import CATEGORIES
from .lexicon import KEYWORDS

LOOKUP = {
    phrase + suffix: slug
    for slug, phrases in KEYWORDS.items()
    for phrase in phrases
    for suffix in ("", "s", "es")
}


def tokens(text: str) -> list[str]:
    return re.findall(r"[^\W_]+", text.lower().replace("’", "").replace("'", ""))


def hits(words: list[str]) -> Counter[str]:
    counts: Counter[str] = Counter()
    for i, word in enumerate(words):
        for phrase in (word, " ".join(words[i - 1:i + 1]) if i else ""):
            if phrase in LOOKUP:
                counts[LOOKUP[phrase]] += 1
    return counts


def choose(counts: Counter[str], kind: str = "unknown") -> tuple[str, float]:
    ranked = sorted(
        (slug for slug in KEYWORDS if counts[slug] and
         (kind == "unknown" or CATEGORIES[slug].kind in (kind, "both"))),
        key=counts.__getitem__, reverse=True,
    )
    if not ranked:
        return "general", 0.5
    tied = len(ranked) > 1 and counts[ranked[0]] == counts[ranked[1]]
    return ranked[0], 0.7 if tied else 1.0
