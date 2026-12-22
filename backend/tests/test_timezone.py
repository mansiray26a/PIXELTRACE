from datetime import datetime, timezone

from app.utils.timezone import as_utc, format_display_timestamp


def test_naive_database_timestamp_is_treated_as_utc():
    timestamp = datetime(2026, 12, 22, 6, 30)
    assert as_utc(timestamp) == datetime(2026, 12, 22, 6, 30, tzinfo=timezone.utc)


def test_fixed_display_timezone_is_asia_kolkata():
    timestamp = datetime(2026, 12, 22, 6, 30, tzinfo=timezone.utc)
    assert format_display_timestamp(timestamp) == "2026-12-22 12:00:00 IST"


def test_missing_timestamp_is_explicit():
    assert format_display_timestamp(None) == "Not completed"
