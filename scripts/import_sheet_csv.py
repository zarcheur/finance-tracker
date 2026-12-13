"""Import a legacy sheet without logging descriptions or raw records."""
import argparse
import csv
import re
import sys
from datetime import datetime
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import create_app
from app.categories import CATEGORIES
from app.extensions import db
from app.models import Transaction, today
from app.money import MAX_CENTAVOS, to_centavos

FIELDS = {"date", "type", "amount", "category", "description"}


def parse_row(row: dict[str, str]) -> Transaction:
    try:
        day = datetime.strptime(row["date"], "%m/%d/%Y").date()
    except ValueError:
        raise ValueError("invalid date") from None
    if day > today():
        raise ValueError("future date")
    value = row["amount"].replace("₱", "").strip()
    if not re.fullmatch(r"[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?", value):
        raise ValueError("invalid amount")
    cents = to_centavos(value.replace(",", ""))
    if not 1 <= abs(cents) <= MAX_CENTAVOS:
        raise ValueError("amount outside allowed range")
    kind = row["type"].lower()
    if kind not in ("income", "expense"):
        kind = "expense" if cents < 0 else "income"
    slug = row["category"].lower()
    if slug not in CATEGORIES or CATEGORIES[slug].kind not in ("both", kind):
        slug = "general"
    description = row["description"]
    if not 1 <= len(description) <= 200 or "\x00" in description:
        raise ValueError("invalid description")
    return Transaction(occurred_on=day, type=kind, category=slug,
                       amount_centavos=abs(cents), description=description)


def import_sheet(path: Path, dry_run: bool) -> None:
    columns = (Transaction.occurred_on, Transaction.type, Transaction.amount_centavos,
               Transaction.description)
    seen = set(db.session.execute(db.select(*columns)))
    skipped = []
    imported = 0
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        reader.fieldnames = [name.strip().lower() for name in reader.fieldnames or []]
        if not FIELDS.issubset(reader.fieldnames):
            raise SystemExit("Expected date, type, amount, category and description headers.")
        for raw in reader:
            try:
                item = parse_row({key: (raw[key] or "").strip() for key in FIELDS})
            except ValueError as error:
                skipped.append((reader.line_num, str(error)))
                continue
            key = (item.occurred_on, item.type, item.amount_centavos, item.description)
            if key in seen:
                skipped.append((reader.line_num, "duplicate"))
                continue
            seen.add(key)
            if not dry_run:
                db.session.add(item)
            imported += 1
    if not dry_run:
        db.session.commit()
    print(f"{'would import' if dry_run else 'imported'} {imported}, skipped {len(skipped)}")
    for line, reason in skipped:
        print(f"Line {line}: {reason}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    with create_app(initialize_tables=not args.dry_run).app_context():
        import_sheet(args.path, args.dry_run)


if __name__ == "__main__":
    main()
