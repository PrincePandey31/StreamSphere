import logging
import os
import shutil
import time
import uuid
from fastapi import FastAPI, Request
from pydantic import BaseModel, Field, ValidationError
from fastapi.responses import JSONResponse

LOGGER = logging.getLogger("streamsphere.media")

class Settings(BaseModel):
    service: str = "streamsphere-media"
    port: int = Field(default=8218, ge=1, le=65535)
    processor_threads: int = Field(default=2, ge=1, le=4)

class ServiceStatus(BaseModel):
    status: str
    service: str
    phase: int = 2

def load_settings() -> Settings:
    try:
        return Settings(port=int(os.getenv("MEDIA_ENGINE_PORT", "8218")),
                        processor_threads=int(os.getenv("MEDIA_PROCESSOR_THREADS", "2")))
    except (ValueError, ValidationError):
        raise RuntimeError("Invalid media service configuration") from None

def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    app = FastAPI(title="StreamSphere Media Engine", version="0.2.0")

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        request_id = str(uuid.uuid4())
        start = time.perf_counter()
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        LOGGER.info("request_id=%s method=%s status=%s duration_ms=%.1f",
                    request_id, request.method, response.status_code, (time.perf_counter() - start) * 1000)
        return response

    @app.get("/health", response_model=ServiceStatus)
    async def health():
        return ServiceStatus(status="ok", service=settings.service)

    @app.get("/ready", response_model=ServiceStatus)
    async def ready():
        tools_ready = all(shutil.which(os.getenv(key, default)) for key, default in
                          [("FFMPEG_PATH", "ffmpeg"), ("FFPROBE_PATH", "ffprobe")])
        if not tools_ready:
            return JSONResponse(status_code=503, content={"status": "not_ready",
                                "service": settings.service, "phase": 2})
        return ServiceStatus(status="ready", service=settings.service)

    @app.exception_handler(Exception)
    async def safe_error(_request: Request, _error: Exception):
        return JSONResponse(status_code=500, content={"error": {"code": "INTERNAL_ERROR", "message": "Media service unavailable."}})

    return app

app = create_app()
