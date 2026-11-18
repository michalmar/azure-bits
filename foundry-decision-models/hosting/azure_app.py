"""Extend the ACA publishing runtime with the authenticated comparison API."""

import os
from contextlib import asynccontextmanager

import reader
from fastapi import Depends, FastAPI, HTTPException, Request
from starlette.routing import Mount

from app.api import comparison_api, comparison_lifespan
from app.config import Settings


def create_app() -> FastAPI:
    if os.environ.get("AUTH_PROVIDER") == "none":
        # Obtain the ACA-generated hostname without exposing any site or inference routes.
        locked = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

        @locked.api_route("/healthz", methods=["GET", "HEAD"])
        async def healthz():
            return {"status": "ok"}

        return locked

    readers = reader.Settings.from_env()
    if readers.provider != "entra" or not readers.allowed_users or readers.local_dev:
        raise ValueError("The live demo requires HTTPS and an explicit Entra reader allowlist.")
    settings = Settings.from_env()
    if settings.mode != "live":
        raise ValueError("The hosted comparison requires live mode.")

    async def authorize(request: Request):
        if not reader.reader_authorized(request, readers):
            raise HTTPException(401, "Reader login required")
        if request.method == "POST" and request.headers.getlist("origin") != [readers.public_base_url]:
            raise HTTPException(403, "Same-origin request required")

    api = FastAPI(
        dependencies=[Depends(authorize)], docs_url=None, redoc_url=None, openapi_url=None,
        redirect_slashes=False,
    )
    api.include_router(comparison_api(prefix=""))
    application = reader.create_app(readers)
    reader_lifespan = application.router.lifespan_context

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        async with reader_lifespan(app), comparison_lifespan(api, settings):
            yield

    application.router.lifespan_context = lifespan
    # Mount before the reader's catch-all Blob route; its session middleware still applies.
    application.router.routes.insert(0, Mount("/api", app=api))
    return application
