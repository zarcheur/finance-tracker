import re
from datetime import date, timedelta
from typing import NamedTuple

from .lexicon import MONTHS, RELATIVE, WEEKDAYS

MONTH = "|".join(MONTHS + [m[:3] for m in MONTHS])
YEAR = r"(?:(?:,\s*|\s+)(\d{4}))?"
NAMED = rf"(?:({MONTH})\.?\s+(\d{{1,2}})|(\d{{1,2}})\s+({MONTH})(?!\.?\s+(?:0?[1-9]|[12]\d|3[01])\b)){YEAR}"
DATE = re.compile(
    r"\b(?:" + "|".join(RELATIVE) + r"|\d+ days? ago|(?:last )?(?:"
    + "|".join(WEEKDAYS) + r")|\d{4}-\d\d-\d\d|\d{1,2}/\d{1,2}(?:/\d{4})?|"
    + NAMED + r")\b", re.I
)
TIME = re.compile(r"\b(?:\d{1,2}:\d\d(?:\s*[ap]m)?|\d{1,2}\s*[ap]m)\b", re.I)


class DateInfo(NamedTuple):
    masked: str
    day: date
    explicit: bool
    future: bool


def resolve(value: str, today: date) -> date | None:
    if value in RELATIVE:
        return today - timedelta(days=RELATIVE[value])
    if value.endswith(" ago"):
        n = int(value.split()[0])
        return today - timedelta(days=n) if 1 <= n <= 365 else None
    weekday = value.removeprefix("last ")
    if weekday in WEEKDAYS:
        delta = (today.weekday() - WEEKDAYS.index(weekday)) % 7
        return today - timedelta(days=delta or (7 if value.startswith("last ") else 0))
    if "-" in value:
        return date.fromisoformat(value)
    if "/" in value:
        month, day, *years = map(int, value.split("/"))
        year = years[0] if years else None
    else:
        match = re.fullmatch(NAMED, value)
        if not match:
            return None
        first, second, third, fourth, explicit = match.groups()
        month = next(i for i, name in enumerate(MONTHS, 1) if name.startswith(first or fourth))
        day = int(second or third)
        year = int(explicit) if explicit else None
    if year is None:
        year = today.year - int((month, day) > (today.month, today.day))
    return date(year, month, day)


def extract(text: str, today: date) -> DateInfo:
    masked = TIME.sub(lambda m: " " * len(m[0]), text)
    days = []
    for match in DATE.finditer(masked):
        try:
            day = resolve(match[0].lower(), today)
        except (ValueError, OverflowError):
            continue
        if day:
            days.append(day)
    future = any(day > today for day in days)
    return DateInfo(DATE.sub(lambda m: " " * len(m[0]), masked),
                    today if future or not days else days[0], bool(days), future)
