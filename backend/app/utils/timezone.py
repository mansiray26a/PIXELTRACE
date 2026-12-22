from datetime import datetime, timezone
from zoneinfo import ZoneInfo

DISPLAY_TIME_ZONE = ZoneInfo("Asia/Kolkata")


def as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def format_display_timestamp(value: datetime | None) -> str:
    utc_value = as_utc(value)
    if utc_value is None:
        return "Not completed"
    return utc_value.astimezone(DISPLAY_TIME_ZONE).strftime("%Y-%m-%d %H:%M:%S %Z")
