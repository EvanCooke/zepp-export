#!/usr/bin/env python3
"""Pull the last month of Zepp health data without re-pulling cached days."""

import json
from datetime import datetime, timedelta
from pathlib import Path

from dotenv import load_dotenv

try:
    from examples.pull_all_health_data import main as pull_all_health_data
except ModuleNotFoundError:
    from pull_all_health_data import main as pull_all_health_data
from zepp_export import ZeppAuthError, ZeppAPIError, ZeppClient
from zepp_export.cli import resolve_credentials


CACHE_DIR = Path(__file__).resolve().parents[1] / "zepp_export" / "data"


def write_day(cache_dir, date, data):
    cache_dir.mkdir(parents=True, exist_ok=True)
    summary_directory = cache_dir / "summary"
    summary_directory.mkdir(parents=True, exist_ok=True)
    keys = {
        "heart_rate": "heart-rate",
        "sleep": "sleep",
        "steps": "steps",
        "stress": "stress",
        "training_load": "training-load",
        "sport_load": "sport-load",
    }
    for key, data_type in keys.items():
        value = data.get(key)
        directory = cache_dir / data_type
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"{date}.json"
        if value is not None:
            with path.open("w", encoding="utf-8") as handle:
                json.dump(value, handle, indent=2, default=str)
        elif path.exists():
            path.unlink()

    with (summary_directory / f"{date}.json").open("w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, default=str)


def pull_month(client, cache_dir=CACHE_DIR, today=None):
    today = today or datetime.now().strftime("%Y-%m-%d")
    cache_dir = Path(cache_dir)
    start = datetime.strptime(today, "%Y-%m-%d") - timedelta(days=29)

    current = start
    while current <= datetime.strptime(today, "%Y-%m-%d"):
        date = current.strftime("%Y-%m-%d")
        summary_path = cache_dir / "summary" / f"{date}.json"

        if date != today and summary_path.exists():
            print(f"{date}: cached")
        else:
            print(f"{date}: pulling")
            data = pull_all_health_data(
                from_date=date,
                to_date=date,
                client=client,
                output_file=False,
            )
            write_day(cache_dir, date, data)

        current += timedelta(days=1)


def main():
    load_dotenv()
    token, user_id, base_url = resolve_credentials()
    if not token or not user_id:
        raise SystemExit(
            "Set ZEPP_TOKEN and ZEPP_USER_ID, or run "
            "'python -m zepp_export login'"
        )

    client = ZeppClient(token=token, user_id=user_id, base_url=base_url)
    try:
        pull_month(client)
    except (ZeppAuthError, ZeppAPIError) as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    raise SystemExit(main())
