"""Main FastAPI Production application entry point with SPA serving, GZip, security headers, and Auto-Sync."""

import asyncio
from contextlib import asynccontextmanager
import mimetypes
import time

mimetypes.add_type("image/webp", ".webp")

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.routes import router as flood_router
from app.bot import telegram_bot, zalo_bot
from app.bot.tg_map_view import render_tg_map_html
from app.core.config import (
    APP_ROOT_DIR,
    APP_TITLE,
    APP_VERSION,
    CORS_ORIGINS,
    FIGURES_DIR,
    FRONTEND_DIST_DIR,
    LIVE_AUTO_REFRESH_S,
    TILES_DIR,
    validate_operator_config,
)
from app.models.auto_sync import watch_research_files_loop
from app.models.surrogate_engine import get_engine
from app.services import live_weather, ops_db


@asynccontextmanager
async def lifespan(_app: FastAPI):
    validate_operator_config()
    ops_db.init_db()
    get_engine()
    await telegram_bot.start()
    await zalo_bot.start()
    stop_event = asyncio.Event()
    watcher_task = asyncio.create_task(watch_research_files_loop(stop_event, interval_s=3.0))
    live_refresh_task = asyncio.create_task(
        live_weather.watch_live_conditions_loop(stop_event, interval_s=LIVE_AUTO_REFRESH_S)
    )
    try:
        yield
    finally:
        stop_event.set()
        await asyncio.gather(watcher_task, live_refresh_task, return_exceptions=True)
        await telegram_bot.stop()
        await zalo_bot.stop()
        ops_db.close_db_pool()


app = FastAPI(title=APP_TITLE, version=APP_VERSION, lifespan=lifespan)

app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_security_and_timing_headers(request: Request, call_next):
    t0 = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    response.headers["X-Process-Time-Ms"] = f"{elapsed_ms:.2f}"
    response.headers["X-Content-Type-Options"] = "nosniff"
    if request.url.path == "/tg-map":
        response.headers["Content-Security-Policy"] = (
            "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org"
        )
    else:
        response.headers["X-Frame-Options"] = "SAMEORIGIN"
    if request.url.path.startswith("/static/tiles/") or request.url.path.startswith("/static/figures/"):
        response.headers.setdefault("Cache-Control", "public, max-age=3600")
    elif request.url.path.startswith("/figures/"):
        response.headers.setdefault("Cache-Control", "public, max-age=86400")
    return response


@app.exception_handler(Exception)
async def global_exception_handler(_request: Request, exc: Exception):
    return JSONResponse(status_code=500, content={"detail": f"Internal server error: {type(exc).__name__}"})


app.include_router(flood_router)
app.mount("/static/tiles", StaticFiles(directory=str(TILES_DIR)), name="sar_tiles")
figures_mount_dir = None
if FIGURES_DIR.exists() and any(FIGURES_DIR.iterdir()):
    figures_mount_dir = FIGURES_DIR
elif (FRONTEND_DIST_DIR / "figures").exists():
    figures_mount_dir = FRONTEND_DIST_DIR / "figures"
elif (APP_ROOT_DIR / "frontend" / "public" / "figures").exists():
    figures_mount_dir = APP_ROOT_DIR / "frontend" / "public" / "figures"
if figures_mount_dir is not None:
    app.mount("/static/figures", StaticFiles(directory=str(figures_mount_dir)), name="research_figures")


@app.get("/tg-map", include_in_schema=False)
def serve_telegram_interactive_map():
    return HTMLResponse(
        render_tg_map_html(),
        headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
    )

# Unified single-origin Production SPA serving when frontend/dist is built
if FRONTEND_DIST_DIR.exists() and (FRONTEND_DIST_DIR / "index.html").exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="frontend_assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path == "api" or full_path.startswith("static/"):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = (FRONTEND_DIST_DIR / full_path).resolve()
        dist_root = FRONTEND_DIST_DIR.resolve()
        if full_path and candidate.is_file() and dist_root in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(
            dist_root / "index.html",
            headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
        )
