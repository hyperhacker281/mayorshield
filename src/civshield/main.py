"""The FastAPI application.

    uvicorn civshield.main:app --reload          # web app at http://127.0.0.1:8000/, API docs at /docs
"""
from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import IntegrityError

from . import db as database
from . import demo
from .api import accounts, act106, comments, control, monitoring, review, setup, tools
from .config import get_settings

log = logging.getLogger("civshield")
WEB_DIR = Path(__file__).parent / "web"
# The web app loads only its own files, so a comment that slips past escaping still cannot run a script.
WEB_CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; "
           "object-src 'none'; base-uri 'none'; frame-ancestors " + os.getenv("CIVSHIELD_FRAME_ANCESTORS", "'none'") + "; form-action 'self'")


def _start_scheduler():
    from apscheduler.schedulers.background import BackgroundScheduler

    from .services import analysis, ingest

    s = get_settings()

    def ingest_job():
        with database.SessionLocal() as session:
            try:
                ingest.sync_all(session)
            except Exception:
                log.exception("ingest job failed")

    def sites_job():
        from .services import sites
        with database.SessionLocal() as session:
            try:
                sites.refresh_due(session)
            except Exception:
                log.exception("official sites job failed")

    def mail_job():
        from .services.act106 import core as act106_core
        with database.SessionLocal() as session:
            try:
                act106_core.sync_all(session)
            except Exception:
                log.exception("act 106 mail job failed")

    def analysis_job():
        with database.SessionLocal() as session:
            try:
                analysis.run_all(session, "hourly")
            except Exception:
                log.exception("analysis job failed")

    scheduler = BackgroundScheduler(timezone="UTC", job_defaults={"coalesce": True, "max_instances": 1})
    scheduler.add_job(ingest_job, "interval", seconds=s.ingest_seconds, id="ingest")
    scheduler.add_job(analysis_job, "interval", minutes=s.analysis_minutes, id="analysis")
    scheduler.add_job(mail_job, "interval", minutes=10, id="act106-mail")

    def scan_job():
        from .services import account_scan
        with database.SessionLocal() as db:
            try:
                account_scan.run_due(db)
            except Exception:  # noqa: BLE001
                log.exception("weekly profile scans failed")
    scheduler.add_job(scan_job, "interval", hours=6, id="account-scans")
    scheduler.add_job(sites_job, "interval", minutes=30, id="official-sites")
    scheduler.start()
    return scheduler


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    if database.engine is None:
        database.init_engine(s.database_url)
    database.create_all()
    scheduler = _start_scheduler() if s.scheduler else None
    yield
    if scheduler is not None:
        scheduler.shutdown(wait=False)


def create_app() -> FastAPI:
    app = FastAPI(
        title="Strážce starosty API",
        version="0.1.0",
        description="Monitoring and triage of social-media attacks on municipal representatives. "
                    "Sign in at POST /api/auth/login and send the token as `Authorization: Bearer <token>`.",
        lifespan=lifespan,
    )
    app.include_router(accounts.router)
    app.include_router(monitoring.router)
    app.include_router(review.router)
    app.include_router(setup.router)
    app.include_router(tools.router)
    app.include_router(comments.router)
    app.include_router(act106.router)
    app.include_router(control.router)

    # Demo data buttons on the sign-in page. Nobody is signed in there, so they exist only when the
    # person running the server switched them on (CIVSHIELD_DEMO_TOOLS=1). Never on a real installation.
    @app.get("/api/demo", include_in_schema=False)
    def demo_status():
        if not demo.enabled():
            return {"enabled": False}
        with database.SessionLocal() as db:
            return {"enabled": True, **demo.status(db)}

    # "enter" signs in as the mayor of the mock town (only that town's account), loading it first if needed.
    @app.post("/api/demo/{action}", include_in_schema=False)
    def demo_action(action: str):
        if not demo.enabled() or action not in ("load", "empty", "enter"):
            return JSONResponse(status_code=404, content={"detail": "Not found"})
        with database.SessionLocal() as db:
            try:
                if action == "enter":
                    return demo.enter(db)
                result = demo.load(db) if action == "load" else demo.empty(db)
            except demo.DemoError as exc:
                return JSONResponse(status_code=409, content={"detail": str(exc)})
        return {"enabled": True, **result}

    @app.exception_handler(IntegrityError)
    async def integrity_error(request: Request, exc: IntegrityError):
        return JSONResponse(status_code=409, content={"detail": "This conflicts with existing data"})

    @app.middleware("http")
    async def web_headers(request: Request, call_next):
        response = await call_next(request)
        if request.url.path.startswith(("/app", "/admin")):
            response.headers["Content-Security-Policy"] = WEB_CSP
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["Referrer-Policy"] = "no-referrer"
            response.headers["Cache-Control"] = "no-cache"
        return response

    @app.get("/", include_in_schema=False)
    def root():
        return RedirectResponse("/app/")

    @app.get("/mock/{external_id}", include_in_schema=False)
    def mock_page(external_id: str):
        """The demo page that stands in for Facebook: one synthetic source, drawn like a social network."""
        from fastapi.responses import HTMLResponse

        from . import mockpage
        page = mockpage.render(external_id)
        if page is None:
            return JSONResponse(status_code=404, content={"detail": "No such demo page"})
        return HTMLResponse(page, headers={"Content-Security-Policy": "default-src 'none'; img-src 'self'; "
                                           "style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
                                           "X-Content-Type-Options": "nosniff"})

    media_dir = get_settings().mock_feed.parent / "media"
    if media_dir.is_dir():
        app.mount("/mock-media", StaticFiles(directory=media_dir), name="mock-media")

    # copies of fetched pictures. The names are long hashes of the content, so they cannot be guessed.
    from .services.images import MEDIA_DIR
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    app.mount("/media", StaticFiles(directory=MEDIA_DIR), name="media")

    # the same web app on two addresses: /app/ for mayors and assistants, /admin/ for the platform admin
    app.mount("/admin", StaticFiles(directory=WEB_DIR, html=True), name="web-admin")
    app.mount("/app", StaticFiles(directory=WEB_DIR, html=True), name="web")

    return app


app = create_app()
