from examples.pull_all_health_data import main as pull_all_health_data
from examples.pull_last_month import pull_month, write_day


class MockClient:
    def __init__(self, heart_rate=None):
        self.calls = {}
        self.calls_by_date = {}
        self.heart_rate = heart_rate

    def _call(self, name):
        self.calls[name] = self.calls.get(name, 0) + 1

    def _call_date(self, date, name):
        self.calls[name] = self.calls.get(name, 0) + 1
        self.calls_by_date.setdefault(date, set()).add(name)

    def get_heart_rate(self, date):
        self._call_date(date, "heart_rate")
        return self.heart_rate if self.heart_rate is not None else [
            {"minute": 60, "time": "01:00", "bpm": 70}
        ]

    def get_sleep(self, date):
        self._call_date(date, "sleep")
        return {"sleep_score": 88}

    def get_steps(self, date):
        self._call_date(date, "steps")
        return {"total_steps": 5000}

    def get_stress(self, from_date, to_date):
        self._call_date(from_date, "stress")
        return []

    def get_training_load(self, from_date, to_date):
        self._call_date(from_date, "training_load")
        return []

    def get_phn(self, from_date, to_date):
        self._call_date(from_date, "phn")
        return []

    def get_sport_load(self, from_date, to_date):
        self._call_date(from_date, "sport_load")
        return []

    def get_vo2_max(self, from_date, to_date):
        self._call("vo2_max")
        return []


def test_pull_all_health_data_returns_existing_sources():
    data = pull_all_health_data(
        from_date="2026-12-14",
        to_date="2026-12-14",
        client=MockClient(),
        output_file=False,
    )

    assert data["heart_rate"][0]["bpm"] == 70
    assert data["sleep"]["sleep_score"] == 88
    assert data["steps"]["total_steps"] == 5000
    assert data["stress"] == []
    assert data["training_load"] == []
    assert data["sport_load"] == []


def test_cached_past_day_is_skipped(tmp_path):
    write_day(
        tmp_path,
        "2026-11-15",
        pull_all_health_data(
            from_date="2026-11-15",
            to_date="2026-11-15",
            client=MockClient(),
            output_file=False,
        ),
    )
    client = MockClient()

    pull_month(client, cache_dir=tmp_path, today="2026-12-14")

    assert "heart_rate" not in client.calls_by_date.get("2026-11-15", set())


def test_today_always_refreshes_and_replaces_partial_cache(tmp_path):
    (tmp_path / "heart-rate").mkdir()
    (tmp_path / "heart-rate" / "2026-12-14.json").write_text('[{"bpm": 1}]')
    client = MockClient()

    pull_month(client, cache_dir=tmp_path, today="2026-12-14")

    assert "heart_rate" in client.calls_by_date["2026-12-14"]
