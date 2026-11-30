import os
import secrets
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse

from .scenario import DOCUMENTS, QUESTION, sample_result

STATIC = Path(__file__).resolve().parents[1] / "static"


def create_app():
    production = os.getenv("APP_ENV") == "production"
    auth = os.getenv("AUTH_PROVIDER")
    settings = None
    authorized = None
    if production and auth:
        from auth import reader_authorized
        from config import Settings
        from publisher import create_app as publisher_app

        settings = Settings.from_env()
        if settings.provider != "entra" or not settings.allowed_users:
            raise ValueError("Production requires Entra and an explicit allowlist")
        authorized = reader_authorized
        app = publisher_app(settings)
        site_route = app.router.routes.pop()
    else:
        app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

        @app.get("/healthz")
        def health():
            return {"status": "ok"}

    index = os.getenv("GRAPH_INDEX_NAME")
    live = bool(settings and index)
    if live:
        from azure.identity.aio import ManagedIdentityCredential

        from .retrieval import graph_path, run_live, search_endpoint

        endpoint = search_endpoint(os.environ["SEARCH_ENDPOINT"])
        graph_path(index)

    def authorize(request):
        if production and not settings:
            raise HTTPException(503, "Demo is locked pending reader configuration")
        if settings and not authorized(request, settings):
            raise HTTPException(401, "Authentication required")

    @app.get("/api/config")
    async def config(request: Request):
        authorize(request)
        documents = [{"id": doc["id"], "title": doc["title"], "text": doc["content"]} for doc in DOCUMENTS]
        edges = [edge for doc in DOCUMENTS for edge in doc["edges"]]
        result = {"question": QUESTION, "documents": documents, "edges": edges, "live": live}
        if live:
            result["csrf"] = request.session.setdefault("csrf", secrets.token_urlsafe(32))
        return result

    @app.get("/api/sample")
    async def sample(request: Request):
        authorize(request)
        return sample_result()

    busy = False
    next_run = 0.0

    @app.post("/api/live")
    async def run(request: Request):
        nonlocal busy, next_run
        authorize(request)
        if not live:
            raise HTTPException(503, "Live Azure runs are disabled here")
        csrf = request.session.get("csrf", "")
        if (request.headers.get("origin") != settings.public_base_url or not csrf
                or not secrets.compare_digest(csrf, request.headers.get("x-csrf-token", ""))):
            raise HTTPException(403, "Same-origin demo session required")
        async for part in request.stream():
            if part:
                raise HTTPException(400, "The live demo only accepts the fixed scenario")
        if busy:
            raise HTTPException(409, "A live demo run is already in progress")
        if time.monotonic() < next_run:
            raise HTTPException(429, "Wait 30 seconds between live runs", headers={"Retry-After": "30"})
        busy = True
        next_run = time.monotonic() + 30
        try:
            async with ManagedIdentityCredential(client_id=settings.azure_client_id) as credential:
                return await run_live(endpoint, index, credential)
        finally:
            busy = False

    if settings:
        app.router.routes.append(site_route)
    elif not production:
        @app.api_route("/{path:path}", methods=["GET", "HEAD"])
        def static(path: str):
            if path not in {"", "index.html", "app.js", "workbench.css", "tokens.css", "baseline.css"}:
                raise HTTPException(404)
            return FileResponse(STATIC / (path or "index.html"))
    else:
        @app.get("/")
        async def locked(request: Request):
            authorize(request)

    return app
