import time
from datetime import timedelta
from uuid import uuid4

import pytest

from app.api.auth.jwt import create_access_token, decode_token


@pytest.mark.parametrize("zone", ["UTC", "Asia/Taipei", "America/Los_Angeles"])
def test_expiry_does_not_depend_on_the_server_time_zone(monkeypatch, zone):
    monkeypatch.setenv("TZ", zone)
    time.tzset()
    try:
        payload = decode_token(create_access_token(uuid4(), "1", expires_delta=timedelta(hours=1)))
        assert abs(payload["exp"] - time.time() - 3600) < 5
    finally:
        monkeypatch.undo()
        time.tzset()
