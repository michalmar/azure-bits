import json
from contextlib import aclosing, asynccontextmanager
from typing import Annotated, Literal

import httpx
from azure.identity.aio import ManagedIdentityCredential
from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, StringConstraints

from .config import Settings
from .scenario import EXAMPLES, QUESTION, ROUTES, preview_results
from .service import ComparisonService


class Ticket(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)] | None = None
    example_id: str | None = None


class Run(Ticket):
    suite: Literal["examples"] | None = None


def example_for(ticket: Ticket) -> dict | None:
    if (ticket.text is None) == (ticket.example_id is None):
        raise HTTPException(422, "Send either an example ID or custom ticket text.")
    if ticket.example_id is not None and ticket.example_id not in EXAMPLES:
        raise HTTPException(422, "Select a known example.")
    return EXAMPLES[ticket.example_id] if ticket.example_id is not None else None


@asynccontextmanager
async def comparison_lifespan(app: FastAPI, settings: Settings):
    app.state.mode = settings.mode
    if settings.mode == "live":
        async with (
            ManagedIdentityCredential(client_id=settings.identity_client_id) as credential,
            httpx.AsyncClient(timeout=30, trust_env=False) as http,
        ):
            app.state.service = ComparisonService(settings, http, credential)
            yield
    else:
        yield


def comparison_api(prefix: str = "/api") -> APIRouter:
    router = APIRouter(prefix=prefix)

    @router.get("/config")
    async def config(request: Request):
        mode = request.app.state.mode
        payload = {"mode": mode, "examples": EXAMPLES, "routes": ROUTES, "question": QUESTION}
        if mode == "preview":
            payload["preview"] = {example_id: preview_results(example_id) for example_id in EXAMPLES}
        return payload

    @router.post("/compare")
    async def compare(ticket: Ticket, request: Request):
        example = example_for(ticket)
        example_id = ticket.example_id
        mode = request.app.state.mode
        if mode == "preview":
            if example_id is None:
                raise HTTPException(422, "Custom tickets require live mode.")
            results = preview_results(example_id)
        else:
            results = await request.app.state.service.compare(example["text"] if example else ticket.text)
        return {"mode": mode, "expected": example["expected"] if example else None, "models": results}

    @router.post("/run")
    async def run(body: Run, request: Request):
        if body.suite:
            if body.text is not None or body.example_id is not None:
                raise HTTPException(422, "Send the example suite or one ticket, not both.")
            tickets = {key: example["text"] for key, example in EXAMPLES.items()}
        else:
            example = example_for(body)
            tickets = {body.example_id: example["text"]} if example else {"custom": body.text}
        if request.app.state.mode != "live":
            raise HTTPException(409, "Preview results are available offline in the demo configuration.")

        async def events():
            async with aclosing(request.app.state.service.stream(tickets)) as results:
                async for ticket_id, model, result in results:
                    yield json.dumps({"ticket": ticket_id, "model": model, "result": result}) + "\n"

        return StreamingResponse(
            events(),
            media_type="application/x-ndjson",
            headers={"Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no"},
        )

    return router
