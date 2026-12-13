import argparse
import json
from dataclasses import asdict
from datetime import date, datetime
from zoneinfo import ZoneInfo

from . import parse_text


def main() -> None:
    cli = argparse.ArgumentParser()
    cli.add_argument("sentence")
    today = datetime.now(ZoneInfo("Asia/Manila")).date()
    result = parse_text(cli.parse_args().sentence, today)
    print(json.dumps(asdict(result), default=date.isoformat, ensure_ascii=False))


if __name__ == "__main__":
    main()
