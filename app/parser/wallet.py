"""Recognize the user's own wallets, preferring longer names at the same position."""
import re

from . import amount, dates


def recognize(text, today, default, rows, prefs):
    labels = {}
    default_id = cash = None
    for w in rows:
        if w.archived_at:
            continue
        p = prefs.get(w.id)
        for label in [w.name, *(p.aliases if p else [])]:
            labels[label.casefold()] = w.id
        if p and p.default_slot:
            default_id = w.id
        if w.kind == "cash" and (cash is None or default_id == w.id):
            cash = w.id
    pattern = re.compile(r"(?<!\w)(?:" + "|".join(map(re.escape, sorted(labels, key=len, reverse=True))) + r")(?!\w)")

    def matches(segment):
        return [labels[m.group()] for m in pattern.finditer(segment.casefold())] if labels else []

    def pick(segment):
        ids = matches(segment)
        return ids[-1] if ids else default_id

    verb = re.match(r"^(transfer|move|withdraw|cash[ -]?out|cash[ -]?in|reload|lipat|maglipat)\b", text, re.I)
    if not verb and labels:
        # Only infer a transfer when two known wallets flank the direction.
        hits = list(pattern.finditer(text.casefold()))
        if len(hits) == 2 and re.fullmatch(r"\s*(?:to|→|->|papunta sa)\s*",
                                            text.casefold()[hits[0].end():hits[1].start()]):
            text = "transfer " + text
            verb = re.match("transfer", text)
    if not verb or not labels:
        return pick, None
    info = dates.extract(text, today)
    rest = info.masked[verb.end():].casefold()
    ids = matches(rest)
    mode = re.sub("[ -]", "", verb.group().lower())
    source, target = (ids + [None, None])[:2]
    if mode in ("cashout", "withdraw"):
        target = target or cash
    elif mode in ("reload", "cashin") or re.search(r"\bto\b.*\bfrom\b", rest):
        if not re.search(r"\bfrom\b.*\bto\b", rest):
            source, target = target or (cash if mode == "cashin" else default_id), source
    values = amount.candidates(pattern.sub(" ", rest))
    fee = values[1].cents if len(values) == 2 and re.search(r"\bfee\b", rest) else 0
    return pick, dict(source_id=source, target_id=target, fee_centavos=fee,
                      amount_centavos=values[0].cents if len(values) == 1 or fee else 0,
                      occurred_on=(info.day if info.explicit else default).isoformat(),
                      description=verb.group().capitalize())
