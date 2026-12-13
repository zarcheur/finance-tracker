from dataclasses import dataclass
from datetime import date

from ..money import MAX_CENTAVOS
from . import amount, category, dates, kind, splitter


@dataclass
class ParsedItem:
    amount_centavos: int
    type: str
    category: str
    occurred_on: date
    description: str
    segment: str
    confidence: float
    flags: dict[str, bool]


@dataclass
class Issue:
    code: str
    segment: str
    message: str


@dataclass
class ParseResult:
    items: list[ParsedItem]
    issues: list[Issue]


def _parse(segment: str, info: dates.DateInfo, result: ParseResult) -> None:
    if info.future:
        result.issues.append(Issue("future_date", segment, "Future date replaced with today."))
    found = amount.candidates(info.masked)
    if not found:
        result.issues.append(Issue("no_amount", segment, "No amount found."))
        return
    cents, ac = amount.choose(found)
    if not 1 <= cents <= MAX_CENTAVOS:
        result.issues.append(Issue("amount_out_of_range", segment, "Enter ₱0.01 to ₱10,000,000."))
        return
    masked = info.masked
    for candidate in reversed(found):
        masked = masked[:candidate.start] + " " + masked[candidate.end:]
    words = category.tokens(masked)
    counts = category.hits(words)
    transaction_type, tc = kind.classify(words, category.choose(counts)[0])
    slug, cc = category.choose(counts, transaction_type)
    flags = {"amount": ac < 1, "type": tc < 0.8, "category": cc < 1, "date": info.future}
    confidence = round(0.4 * ac + 0.3 * tc + 0.3 * cc, 2)
    result.items.append(ParsedItem(cents, transaction_type, slug, info.day, segment[:200],
                                   segment, confidence, flags))


def parse_text(text: str, today: date, default_date: date | None = None) -> ParseResult:
    segments = splitter.split(text, today)
    infos = [dates.extract(segment, today) for segment in segments]
    share_last = infos[-1].explicit and not any(info.explicit for info in infos[:-1])
    result = ParseResult([], [])
    for segment, info in zip(segments, infos):
        if share_last and not info.explicit:
            info = info._replace(day=infos[-1].day, future=infos[-1].future)
        elif default_date and not info.explicit:
            info = info._replace(day=default_date)
        _parse(segment, info, result)
    return result
