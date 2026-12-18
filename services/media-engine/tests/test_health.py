import pytest
from fastapi.testclient import TestClient
from app.main import create_app, Settings, load_settings

def test_health_and_request_id():
    client = TestClient(create_app(Settings()))
    result = client.get("/health")
    assert result.status_code == 200
    assert result.json() == {"status": "ok", "service": "streamsphere-media", "phase": 2}
    assert result.headers["X-Request-ID"]

def test_ready_and_missing_route(monkeypatch):
    monkeypatch.setattr("app.main.shutil.which", lambda _: "/fake/tool")
    client = TestClient(create_app(Settings()))
    assert client.get("/ready").json()["status"] == "ready"
    assert client.get("/processing/jobs").status_code == 404

@pytest.mark.parametrize("value", ["0", "65536", "invalid"])
def test_invalid_port(monkeypatch, value):
    monkeypatch.setenv("MEDIA_ENGINE_PORT", value)
    with pytest.raises(RuntimeError, match="Invalid media service configuration"):
        load_settings()

def test_worker_thread_limit(monkeypatch):
    monkeypatch.setenv("MEDIA_PROCESSOR_THREADS", "8")
    with pytest.raises(RuntimeError, match="Invalid media service configuration"):
        load_settings()
