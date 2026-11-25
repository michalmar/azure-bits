import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import aclosing
from time import perf_counter

import httpx
from azure.core.exceptions import ClientAuthenticationError
from azure.identity.aio import ManagedIdentityCredential

from .config import Settings
from .scenario import QUESTION, QUESTION_NAME, ROUTES


TOKEN_SCOPE = "https://cognitiveservices.azure.com/.default"
MODELS = ("decision", "luna")
logger = logging.getLogger(__name__)


class InvalidDecision(ValueError):
    pass


class RefusedDecision(ValueError):
    pass


def decision_response(payload: dict, model: str) -> dict:
    answers = payload.get("answers") if isinstance(payload, dict) else None
    if model == "decision":
        answer = answers.get(QUESTION_NAME) if isinstance(answers, dict) else None
    else:
        answer = next(
            (item for item in answers if isinstance(item, dict) and item.get("name") == QUESTION_NAME),
            None,
        ) if isinstance(answers, list) else None
    if not isinstance(answer, dict):
        raise InvalidDecision
    if answer.get("type") == "refusal":
        raise RefusedDecision
    choice = answer.get("choice")
    if answer.get("type") != "choice" or not isinstance(choice, str) or choice not in ROUTES:
        raise InvalidDecision

    raw = answer.get("probabilities")
    if model == "luna":
        if not isinstance(raw, list):
            raise InvalidDecision
        probabilities = {}
        for item in raw:
            if not isinstance(item, dict) or not isinstance(item.get("value"), str):
                raise InvalidDecision
            value = item["value"]
            if value in probabilities:
                raise InvalidDecision
            probabilities[value] = item.get("probability")
    else:
        probabilities = raw
    if not isinstance(probabilities, dict) or probabilities.keys() != ROUTES.keys() or any(
        type(p) not in (int, float) or not 0 <= p <= 1 for p in probabilities.values()
    ):
        raise InvalidDecision

    usage = payload.get("usage")
    tokens = {
        key: usage[key]
        for key in ("input_tokens", "output_tokens")
        if isinstance(usage, dict) and type(usage.get(key)) is int and usage[key] >= 0
    }
    if model == "luna" and isinstance(usage, dict) and "input_tokens_details" in usage:
        details = usage["input_tokens_details"]
        keys = ("cached_tokens", "cache_write_tokens")
        # Preserve the distinction between unreported counters and malformed telemetry.
        tokens["input_tokens_details"] = {
            key: value if type(value) is int and value >= 0 else None
            for key, value in details.items() if key in keys
        } if isinstance(details, dict) else None
    return {"choice": choice, "probabilities": probabilities, "usage": tokens or None}


class ComparisonService:
    def __init__(
        self,
        settings: Settings,
        http: httpx.AsyncClient,
        credential: ManagedIdentityCredential,
    ) -> None:
        self.settings = settings
        self.http = http
        self.credential = credential

    async def compare(self, text: str) -> dict:
        async with aclosing(self.stream({"ticket": text})) as results:
            return {model: result async for _, model, result in results}

    async def stream(self, tickets: dict[str, str]) -> AsyncIterator[tuple[str, str, dict]]:
        try:
            token = (await asyncio.wait_for(self.credential.get_token(TOKEN_SCOPE), timeout=10)).token
        except (ClientAuthenticationError, TimeoutError) as exc:
            logger.warning("Foundry managed identity authentication failed (%s).", type(exc).__name__)
            for ticket_id in tickets:
                for model in MODELS:
                    yield ticket_id, model, {"error": "Managed identity is unavailable or could not authenticate."}
            return

        started = perf_counter()
        completed: asyncio.Queue[tuple[str, str, dict] | asyncio.Task[None]] = asyncio.Queue()

        async def run_lane(model: str) -> None:
            for ticket_id, text in tickets.items():
                url, body = self.request(model, text)
                result = await self.call(model, url, body, token)
                elapsed = round((perf_counter() - started) * 1000, 1)
                completed.put_nowait((ticket_id, model, {**result, "batch_elapsed_ms": elapsed}))

        tasks = [asyncio.create_task(run_lane(model)) for model in MODELS]
        for task in tasks:
            task.add_done_callback(completed.put_nowait)
        try:
            remaining = len(tasks)
            while remaining:
                item = await completed.get()
                if isinstance(item, asyncio.Task):
                    item.result()
                    remaining -= 1
                else:
                    yield item
        finally:
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    def request(self, model: str, text: str) -> tuple[str, dict]:
        question = {"type": "choice", "instructions": QUESTION}
        if model == "decision":
            return (
                f"{self.settings.decision_endpoint}/providers/microsoft/v1/systemone",
                {
                    "model": self.settings.decision_deployment,
                    "state": text,
                    "questions": {QUESTION_NAME: {**question, "criteria": ROUTES}},
                },
            )
        return (
            f"{self.settings.luna_endpoint}/openai/v1/decisions",
            {
                "model": self.settings.luna_deployment,
                "input": text,
                "questions": [{
                    **question,
                    "name": QUESTION_NAME,
                    "choices": [
                        {"value": key, "description": description}
                        for key, description in ROUTES.items()
                    ],
                }],
            },
        )

    async def call(self, model: str, url: str, body: dict, token: str) -> dict:
        started = perf_counter()
        try:
            response = await self.http.post(
                url, json=body, headers={"Authorization": f"Bearer {token}"},
            )
            elapsed = round((perf_counter() - started) * 1000, 1)
            response.raise_for_status()
            return {**decision_response(response.json(), model), "latency_ms": elapsed}
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            action = {
                401: "Check managed identity authentication.",
                403: "Check the managed identity's Foundry inference permissions.",
                404: "Check the deployment name, endpoint, and API availability in this region.",
                429: "The deployment is rate limited; try again later.",
            }.get(status, "Check the deployment configuration or try again later.")
            message = f"Foundry returned HTTP {status}. {action}"
        except httpx.TimeoutException:
            message = "The model request timed out. Try again."
        except httpx.RequestError:
            message = "Could not reach the model endpoint. Check network access."
        except RefusedDecision:
            message = "The model refused this ticket and did not return a routing decision."
        except ValueError:
            message = "Foundry returned an invalid choice or probability distribution."
        logger.warning("%s: %s", model, message)
        return {"error": message}
