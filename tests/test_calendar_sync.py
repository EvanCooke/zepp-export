"""Tests for local iCloud calendar synchronization."""

from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from icalendar import Calendar, Event

from zepp_export.calendar_sync import (
    ICloudCalendarSync,
    InvalidCalendarSelectionError,
)
from zepp_export.server import create_app


def _calendar_data():
    calendar = Calendar()
    calendar.add("version", "2.0")
    event = Event()
    event.add("uid", "recurring-meeting")
    event.add("dtstart", date(2026, 12, 14))
    event.add("dtend", date(2026, 12, 15))
    event.add("rrule", {"freq": "daily", "count": 3})
    event.add("summary", "Daily event")
    calendar.add_component(event)
    return calendar.to_ical()


class FakeCalendar:
    url = "https://caldav.icloud.com/calendar/home/"
    name = "Personal"

    def __init__(self):
        self.search_calls = 0

    def search(self, start, end, event, expand):
        self.search_calls += 1
        return [SimpleNamespace(data=_calendar_data())]


class FakePrincipal:
    def __init__(self, calendars):
        self._calendars = calendars

    def calendars(self):
        return self._calendars


class FakeDAVClient:
    def __init__(self, calendar):
        self._principal = FakePrincipal([calendar])

    def principal(self):
        return self._principal


def test_selected_recurring_events_are_expanded_and_cached(tmp_path):
    calendar = FakeCalendar()
    client = FakeDAVClient(calendar)
    sync = ICloudCalendarSync(
        "user@example.com",
        "app-password",
        selection_file=tmp_path / "calendar-selection.json",
    )

    with patch("zepp_export.calendar_sync.DAVClient", return_value=client):
        selected = sync.select_calendars([calendar.url])
        events = sync.events(date(2026, 12, 14), date(2026, 12, 16))
        cached_events = sync.events(date(2026, 12, 14), date(2026, 12, 16))

    assert selected == [calendar.url]
    assert [event["start_date"] for event in events] == [
        "2026-12-14",
        "2026-12-15",
        "2026-12-16",
    ]
    assert events[0]["all_day"] is True
    assert events[0]["end_date"] == "2026-12-14"
    assert events[0]["calendar_name"] == "Personal"
    assert events[0]["title"] == "Daily event"
    assert cached_events == events
    assert calendar.search_calls == 1


def test_selection_rejects_unknown_calendar(tmp_path):
    calendar = FakeCalendar()
    sync = ICloudCalendarSync(
        "user@example.com",
        "app-password",
        selection_file=tmp_path / "calendar-selection.json",
    )

    with patch("zepp_export.calendar_sync.DAVClient", return_value=FakeDAVClient(calendar)):
        with pytest.raises(InvalidCalendarSelectionError):
            sync.select_calendars(["https://caldav.icloud.com/calendar/unknown/"])


def test_calendar_api_lists_saves_and_returns_selected_events():
    calendar = {"id": "calendar-1", "name": "Personal"}

    class CalendarAPI:
        selected_ids = []

        def list_calendars(self):
            return [calendar]

        def selected_calendar_ids(self):
            return self.selected_ids

        def select_calendars(self, calendar_ids):
            self.selected_ids = calendar_ids
            return calendar_ids

        def events(self, start_date, end_date):
            return [{
                "start_date": start_date.isoformat(),
                "title": "Appointment",
            }]

    app = create_app(object(), calendar_sync=CalendarAPI())
    app.config["TESTING"] = True
    client = app.test_client()

    calendars_response = client.get("/api/calendar/calendars")
    assert calendars_response.get_json()["calendars"] == [calendar]

    selection_response = client.put(
        "/api/calendar/selection",
        json={"calendar_ids": ["calendar-1"]},
    )
    assert selection_response.get_json()["selected_ids"] == ["calendar-1"]

    events_response = client.get(
        "/api/calendar/events?from=2026-12-14&to=2026-12-20"
    )
    assert events_response.status_code == 200
    assert events_response.get_json()["events"][0]["title"] == "Appointment"


def test_calendar_events_do_not_contact_provider_without_saved_selection():
    class CalendarAPI:
        def selected_calendar_ids(self):
            return []

        def events(self, start_date, end_date):
            raise AssertionError("Should not sync when no calendars are selected")

    app = create_app(object(), calendar_sync=CalendarAPI())
    app.config["TESTING"] = True
    response = app.test_client().get(
        "/api/calendar/events?from=2026-12-14&to=2026-12-20"
    )

    assert response.status_code == 200
    assert response.get_json() == {
        "configured": True,
        "selected_ids": [],
        "events": [],
    }
