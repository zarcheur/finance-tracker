import re
import unicodedata
from datetime import date

from .amount import CANDIDATE, candidates
from .dates import DATE, extract

SEPARATOR = re.compile(r"\n|;|,\s+|\b(?:and|then|tapos|saka|plus)\b", re.I)


def split(text: str, today: date) -> list[str]:
    text = unicodedata.normalize("NFKC", text.strip()[:500])
    text = re.sub(r"[^\S\n]+", " ", text)
    # Protect the comma in a calendar date and "and" inside number words.
    spans = [m.span() for m in DATE.finditer(text)]
    spans.extend(m.span() for m in CANDIDATE.finditer(text))
    cuts = [(m.start(), m.end()) for m in SEPARATOR.finditer(text)
            if not any(a <= m.start() < b for a, b in spans)]
    boundaries = []
    previous = (0, 0)
    for cut in cuts + [(len(text), len(text))]:
        piece = text[previous[1]:cut[0]]
        if candidates(extract(piece, today).masked):
            boundaries.append(previous if boundaries else (0, 0))
        previous = cut
    if not boundaries:
        boundaries.append((0, 0))
    ends = [a for a, _ in boundaries[1:]] + [len(text)]
    return [" ".join(text[b:end].split()) for (_, b), end in zip(boundaries, ends)]
