import re
from typing import NamedTuple

from ..money import to_centavos
from .lexicon import NUMBERS, PREPOSITIONS, SMALL, TENS, UNITS

ONES = "(?:" + "|".join(SMALL[:9]) + ")"
LOW = "(?:(?:" + "|".join(TENS) + rf")(?:[ -]{ONES})?|" + "|".join(SMALL) + ")"
GROUP = rf"(?:{ONES} hundred(?: (?:and )?{LOW})?|{LOW})"
WORDS = rf"{GROUP}(?: thousand(?: (?:and )?{GROUP})?)?"
DIGITS = r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?k?"
CANDIDATE = re.compile(
    rf"(?<!\w)(?P<prefix>₱ *|php *|p(?=\d))?(?P<number>{DIGITS}|{WORDS})"
    r"(?P<suffix> *(?:pesos?|piso|php))?(?!\w)", re.I
)
UNIT = re.compile(r" *(?:%|(?:" + "|".join(UNITS) + r")\b)", re.I)
PRIORITY = re.compile(r"\b(?:" + "|".join(PREPOSITIONS) + r")\s*$", re.I)


class Candidate(NamedTuple):
    start: int
    end: int
    cents: int
    rank: int


def centavos(value: str) -> int:
    if value[0].isdigit():
        digits = value.removesuffix("k").replace(",", "")
        return to_centavos(digits + ("e3" if value.endswith("k") else ""))
    total = group = 0
    for word in value.replace("-", " ").split():
        if word == "thousand":
            total, group = group * 1000, 0
        elif word == "hundred":
            group *= 100
        else:
            group += NUMBERS.get(word, 0)
    return (total + group) * 100


def candidates(text: str) -> list[Candidate]:
    found = []
    for match in CANDIDATE.finditer(text):
        before = text[:match.start()]
        currency = match["prefix"] or match["suffix"]
        if re.search(r"(?:#|\bno\.) *$", before, re.I):
            continue
        if not currency and UNIT.match(text[match.end():]):
            continue
        rank = 0 if currency else 1 if PRIORITY.search(before) else 2
        found.append(Candidate(match.start(), match.end(), centavos(match["number"].lower()), rank))
    return found


def choose(found: list[Candidate]) -> tuple[int, float]:
    winner = min(found, key=lambda c: c.rank)
    multiple = any(c.rank == winner.rank and c.cents != winner.cents for c in found)
    return winner.cents, 0.6 if multiple else 0.7 if winner.rank == 2 else 1.0
