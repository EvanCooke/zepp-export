"""Read-only iCloud Calendar access through CalDAV."""

from __future__ import annotations

import json
import os
import time
from datetime import date, datetime, time as datetime_time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from caldav import DAVClient
from caldav.lib.error import AuthorizationError, DAVError
from icalendar import Calendar
from niquests.exceptions import RequestException
import recurring_ical_events


CONFIG_DIR = Path.home() / ".zepp-export"
SELECTION_FILE = CONFIG_DIR / "calendar-selection.json"
EVENT_CACHE_SECONDS = 900
CALENDAR_CACHE_SECONDS = 900


class CalendarSyncError(Exception):
    """Raised when iCloud Calendar cannot be read or configured."""


class InvalidCalendarSelectionError(CalendarSyncError):
    """Raised when a requested calendar ID is not available."""


class ICloudCalendarSync:
    """Read selected iCloud calendars and expand recurring events locally."""

    def __init__(
        self,
        username: str,
        app_password: str,
        base_url: str = "https://caldav.icloud.com",
        selection_file: Path = SELECTION_FILE,
        timezone_name: str = "Europe/Berlin",
    ):
        self.username = username
        self.app_password = app_password
        self.base_url = base_url
        self.selection_file = Path(selection_file)
        self.timezone = ZoneInfo(timezone_name)
        self._event_cache = {}
        self._calendar_cache = None

    def _client(self):
        return DAVClient(
            url=self.base_url,
            username=self.username,
            password=self.app_password,
            timeout=20,
        )

    def _calendar_objects(self):
        if (
            self._calendar_cache
            and time.monotonic() - self._calendar_cache[0] < CALENDAR_CACHE_SECONDS
        ):
            return self._calendar_cache[1]

        try:
            calendars = self._client().principal().calendars()
        except AuthorizationError as exc:
            raise CalendarSyncError(
                "iCloud rejected the credentials. Check the Apple ID and app-specific password."
            ) from exc
        except (DAVError, RequestException, OSError) as exc:
            raise CalendarSyncError(
                "Could not reach iCloud Calendar. Check the connection and CalDAV settings."
            ) from exc
        self._calendar_cache = (time.monotonic(), calendars)
        return calendars

    def list_calendars(self) -> list[dict]:
        return [
            {
                "id": str(calendar.url),
                "name": str(calendar.name or "Calendar"),
            }
            for calendar in self._calendar_objects()
        ]

    def selected_calendar_ids(self) -> list[str]:
        if not self.selection_file.exists():
            return []

        try:
            selection = json.loads(self.selection_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise CalendarSyncError("Could not read the saved calendar selection.") from exc

        calendar_ids = selection.get("calendar_ids") if isinstance(selection, dict) else None
        if not isinstance(calendar_ids, list) or not all(
            isinstance(calendar_id, str) for calendar_id in calendar_ids
        ):
            raise CalendarSyncError("The saved calendar selection is invalid.")
        return calendar_ids

    def select_calendars(self, calendar_ids: list[str]) -> list[str]:
        calendars = self.list_calendars()
        available_ids = {calendar["id"] for calendar in calendars}
        unknown_ids = set(calendar_ids) - available_ids
        if unknown_ids:
            raise InvalidCalendarSelectionError(
                "One or more selected calendars are no longer available. Refresh the list."
            )

        selected = list(dict.fromkeys(calendar_ids))
        self.selection_file.parent.mkdir(parents=True, exist_ok=True)
        self.selection_file.write_text(
            json.dumps({"calendar_ids": selected}, indent=2),
            encoding="utf-8",
        )
        self._event_cache.clear()
        return selected

    def events(self, start_date: date, end_date: date) -> list[dict]:
        selected_ids = self.selected_calendar_ids()
        if not selected_ids:
            return []

        cache_key = (start_date, end_date, tuple(sorted(selected_ids)))
        cached = self._event_cache.get(cache_key)
        if cached and time.monotonic() - cached[0] < EVENT_CACHE_SECONDS:
            return cached[1]

        start = datetime.combine(start_date, datetime_time.min, self.timezone)
        end = datetime.combine(end_date + timedelta(days=1), datetime_time.min, self.timezone)
        try:
            selected_calendars = [
                calendar for calendar in self._calendar_objects()
                if str(calendar.url) in selected_ids
            ]
            events = []
            for calendar in selected_calendars:
                calendar_id = str(calendar.url)
                calendar_name = str(calendar.name or "Calendar")
                resources = calendar.search(
                    start=start,
                    end=end,
                    event=True,
                    expand=False,
                )
                for resource in resources:
                    parsed_calendar = Calendar.from_ical(resource.data)
                    occurrences = recurring_ical_events.of(parsed_calendar).between(start, end)
                    for component in occurrences:
                        event = self._serialize_event(
                            component,
                            calendar_id,
                            calendar_name,
                        )
                        if event and (
                            event["end_date"] >= start_date.isoformat()
                            and event["start_date"] <= end_date.isoformat()
                        ):
                            events.append(event)
        except AuthorizationError as exc:
            raise CalendarSyncError(
                "iCloud rejected the credentials. Check the Apple ID and app-specific password."
            ) from exc
        except (DAVError, RequestException, OSError) as exc:
            raise CalendarSyncError(
                "Could not read events from iCloud Calendar. Check the connection and selection."
            ) from exc
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            raise CalendarSyncError(
                "iCloud returned calendar data that could not be interpreted."
            ) from exc

        events.sort(key=lambda event: (event["start_date"], event["start"], event["title"]))
        self._event_cache = {cache_key: (time.monotonic(), events)}
        return events

    def _serialize_event(
        self,
        component,
        calendar_id: str,
        calendar_name: str,
    ) -> dict | None:
        start_property = component.get("DTSTART")
        if start_property is None:
            return None

        start_value = start_property.dt
        all_day = isinstance(start_value, date) and not isinstance(start_value, datetime)
        if all_day:
            start = start_value.isoformat()
            start_date = start_value.isoformat()
            end_property = component.get("DTEND")
            end_value = end_property.dt if end_property else start_value + timedelta(days=1)
            end = end_value.isoformat()
            last_event_date = end_value - timedelta(days=1)
            end_date = max(start_value, last_event_date).isoformat()
        else:
            if start_value.tzinfo is None:
                start_value = start_value.replace(tzinfo=self.timezone)
            start_value = start_value.astimezone(self.timezone)
            start = start_value.isoformat()
            start_date = start_value.date().isoformat()
            end_property = component.get("DTEND")
            if end_property:
                end_value = end_property.dt
            elif component.get("DURATION"):
                end_value = start_value + component.get("DURATION").dt
            else:
                end_value = start_value
            if isinstance(end_value, datetime):
                if end_value.tzinfo is None:
                    end_value = end_value.replace(tzinfo=self.timezone)
                end_value = end_value.astimezone(self.timezone)
                end = end_value.isoformat()
                last_event_date = (
                    end_value - timedelta(microseconds=1)
                    if end_value > start_value
                    else start_value
                )
                end_date = last_event_date.date().isoformat()
            else:
                end = end_value.isoformat()
                end_date = end_value.isoformat()

        return {
            "id": f"{component.get('UID', '')}:{start}",
            "calendar_id": calendar_id,
            "calendar_name": calendar_name,
            "title": str(component.get("SUMMARY") or "Untitled event"),
            "start": start,
            "end": end,
            "start_date": start_date,
            "end_date": end_date,
            "all_day": all_day,
        }


def create_calendar_sync_from_env() -> ICloudCalendarSync | None:
    username = os.getenv("ICLOUD_USERNAME")
    app_password = os.getenv("ICLOUD_APP_PASSWORD")
    if not username and not app_password:
        return None
    if not username or not app_password:
        raise CalendarSyncError(
            "Set both ICLOUD_USERNAME and ICLOUD_APP_PASSWORD to enable iCloud Calendar."
        )

    return ICloudCalendarSync(
        username=username,
        app_password=app_password,
        base_url=os.getenv("ICLOUD_CALDAV_URL", "https://caldav.icloud.com"),
        timezone_name=os.getenv("ZEPP_TIMEZONE", "Europe/Berlin"),
    )
