import asyncio
import json
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from azure.core.credentials import AccessToken
from azure.identity import CredentialUnavailableError
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.scenario import EXAMPLES, QUESTION, ROUTES
from app.service import ComparisonService, TOKEN_SCOPE, decision_response


PROBABILITIES = {"billing": 0.95, "technical": 0.01, "account": 0.02, "general": 0.02}
MICROSOFT_RESPONSE = {
    "answers": {"queue": {"type": "choice", "choice": "billing", "probabilities": PROBABILITIES}},
    "usage": {"input_tokens": 84, "output_tokens": 0},
}
LUNA_RESPONSE = {
    "answers": [{
        "type": "choice",
        "name": "queue",
        "choice": "billing",
        "probabilities": [
            {"value": key, "probability": value} for key, value in PROBABILITIES.items()
        ],
        "confidence": 0.92,
    }],
    "usage": {
        "input_tokens": 116, "output_tokens": 0,
        "input_tokens_details": {"cached_tokens": 0, "cache_write_tokens": 0},
    },
}
LIVE = Settings(
    mode="live",
    decision_endpoint="https://existing.services.ai.azure.com",
    luna_endpoint="https://existing.openai.azure.com",
    decision_deployment="my-decision",
    luna_deployment="my-luna",
)


class ConfigurationTests(unittest.TestCase):
    def test_derives_endpoints_and_keeps_override(self):
        with patch.dict(os.environ, {
            "DECISION_DEMO_MODE": "live",
            "FOUNDRY_PROJECT_URL": "https://existing.services.ai.azure.com/api/projects/default/",
            "LUNA_ENDPOINT": "https://separate.openai.azure.com/",
        }, clear=True):
            settings = Settings.from_env()
        self.assertEqual(settings.decision_endpoint, LIVE.decision_endpoint)
        self.assertEqual(settings.luna_endpoint, "https://separate.openai.azure.com")

    def test_rejects_non_azure_authorization_targets(self):
        with patch.dict(os.environ, {
            "DECISION_DEMO_MODE": "live",
            "DECISION_ENDPOINT": "https://azure.com@example.com",
            "LUNA_ENDPOINT": LIVE.luna_endpoint,
        }, clear=True):
            with self.assertRaisesRegex(ValueError, "DECISION_ENDPOINT"):
                Settings.from_env()


class UsageTests(unittest.TestCase):
    def test_pricing_counters_preserve_malformed_vs_absent_details(self):
        response = {**LUNA_RESPONSE, "usage": {
            "input_tokens": 1024, "output_tokens": 0,
            "input_tokens_details": {"cached_tokens": True, "audio_tokens": 17},
        }}
        self.assertEqual(decision_response(response, "luna")["usage"], {
            "input_tokens": 1024, "output_tokens": 0,
            "input_tokens_details": {"cached_tokens": None},
        })
        self.assertIsNone(decision_response({**LUNA_RESPONSE, "usage": None}, "luna")["usage"])


class AppTests(unittest.TestCase):
    def test_preview_serves_examples_without_creating_a_credential(self):
        with patch("app.api.ManagedIdentityCredential") as credential, TestClient(create_app(Settings())) as client:
            config = client.get("/api/config").json()
            self.assertEqual(config["mode"], "preview")
            self.assertEqual(len(config["examples"]), 10)
            self.assertTrue(all(example["expected"] in ROUTES for example in config["examples"].values()))
            self.assertEqual(set(config["preview"]), set(EXAMPLES))
            response = client.post("/api/compare", json={"example_id": "invoice_address"})
            self.assertEqual(response.status_code, 200)
            data = response.json()
            self.assertEqual(config["preview"]["invoice_address"], data["models"])
            self.assertEqual(data["mode"], "preview")
            self.assertEqual(data["expected"], "billing")
            self.assertEqual(data["models"]["decision"]["choice"], "billing")
            self.assertIsNone(data["models"]["decision"]["latency_ms"])
            self.assertIsNone(data["models"]["luna"]["usage"])
            credential.assert_not_called()

    def test_live_passes_only_the_selected_text_to_the_service(self):
        with TestClient(create_app(LIVE)) as client:
            compare = AsyncMock(return_value={})
            client.app.state.service.compare = compare
            response = client.post("/api/compare", json={"text": "  A fictional support ticket. "})
            self.assertEqual(response.json(), {"mode": "live", "expected": None, "models": {}})
            compare.assert_awaited_once_with("A fictional support ticket.")
            response = client.post("/api/compare", json={"example_id": "billing"})
            self.assertEqual(response.json()["expected"], "billing")
            self.assertEqual(compare.await_args.args, (EXAMPLES["billing"]["text"],))

    def test_rejects_dual_inputs_unknown_examples_or_custom_preview(self):
        with TestClient(create_app(Settings())) as client:
            for body in (
                {}, {"example_id": "unknown"}, {"text": "custom"},
                {"example_id": "billing", "text": "custom"},
            ):
                with self.subTest(body=body):
                    self.assertEqual(client.post("/api/compare", json=body).status_code, 422)

    def test_run_streams_bounded_suite_and_rejects_mixed_inputs(self):
        async def responses(tickets):
            self.assertEqual(tickets, {key: item["text"] for key, item in EXAMPLES.items()})
            for model in ("decision", "luna"):
                for key in tickets:
                    yield key, model, {"latency_ms": 125 if model == "decision" else 360}

        with TestClient(create_app(LIVE)) as client:
            with patch.object(client.app.state.service, "stream", side_effect=responses):
                response = client.post("/api/run", json={"suite": "examples"})
                self.assertEqual(response.status_code, 200)
                self.assertIn("application/x-ndjson", response.headers["content-type"])
                events = [json.loads(line) for line in response.iter_lines()]
                self.assertEqual(len(events), 2 * len(EXAMPLES))
                self.assertEqual(events[0], {"ticket": "billing", "model": "decision", "result": {"latency_ms": 125}})
                self.assertEqual(client.post("/api/run", json={"suite": "examples", "text": "custom"}).status_code, 422)
                self.assertEqual(client.post("/api/run", json={"suite": "any"}).status_code, 422)


class ServiceTests(unittest.IsolatedAsyncioTestCase):
    async def test_models_run_in_parallel_but_each_processes_tickets_in_order(self):
        release = {model: asyncio.Event() for model in ("decision", "luna")}
        first_pair_started = asyncio.Event()
        second_decision_started = asyncio.Event()
        starts = {model: [] for model in release}
        credential = AsyncMock()
        credential.get_token.return_value = AccessToken("fixture-token", 0)

        async def handler(request):
            payload = json.loads(request.content)
            model = "decision" if "state" in payload else "luna"
            text = payload["state"] if model == "decision" else payload["input"]
            starts[model].append(text)
            if all(starts.values()):
                first_pair_started.set()
            if text == "first ticket":
                await release[model].wait()
            elif model == "decision":
                second_decision_started.set()
            return httpx.Response(200, json=MICROSOFT_RESPONSE if model == "decision" else LUNA_RESPONSE)

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            results = ComparisonService(LIVE, http, credential).stream({"one": "first ticket", "two": "second ticket"})
            first = asyncio.create_task(anext(results))
            try:
                await asyncio.wait_for(first_pair_started.wait(), timeout=1)
                self.assertEqual(starts, {"decision": ["first ticket"], "luna": ["first ticket"]})
                release["decision"].set()
                first_result = await asyncio.wait_for(first, timeout=1)
                self.assertEqual(first_result[:2], ("one", "decision"))
                # The worker must advance while the other lane and stream consumer are paused.
                await asyncio.wait_for(second_decision_started.wait(), timeout=1)
                second_result = await asyncio.wait_for(anext(results), timeout=1)
                self.assertEqual(second_result[:2], ("two", "decision"))
                self.assertGreaterEqual(second_result[2]["batch_elapsed_ms"], first_result[2]["batch_elapsed_ms"])
                self.assertGreaterEqual(second_result[2]["batch_elapsed_ms"], second_result[2]["latency_ms"])
                self.assertEqual(starts["luna"], ["first ticket"])
                release["luna"].set()
                self.assertEqual([(ticket, model) async for ticket, model, _ in results], [("one", "luna"), ("two", "luna")])
            finally:
                if not first.done():
                    first.cancel()
                    await asyncio.gather(first, return_exceptions=True)
                await results.aclose()
        credential.get_token.assert_awaited_once_with(TOKEN_SCOPE)

    async def run_comparison(self, handler, *, token_error=None):
        credential = AsyncMock()
        credential.get_token.return_value = AccessToken("fixture-token", 0)
        credential.get_token.side_effect = token_error
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            results = await ComparisonService(LIVE, client, credential).compare(EXAMPLES["billing"]["text"])
        credential.get_token.assert_awaited_once_with(TOKEN_SCOPE)
        return results

    async def test_native_apis_receive_same_question_and_choices_in_parallel(self):
        requests = {}
        both_started = asyncio.Event()

        async def handler(request):
            self.assertEqual(request.headers["Authorization"], "Bearer fixture-token")
            requests[str(request.url)] = json.loads(request.content)
            if len(requests) == 2:
                both_started.set()
            await asyncio.wait_for(both_started.wait(), timeout=1)
            return httpx.Response(200, json=MICROSOFT_RESPONSE if "systemone" in str(request.url) else LUNA_RESPONSE)

        results = await self.run_comparison(handler)
        decision = requests[f"{LIVE.decision_endpoint}/providers/microsoft/v1/systemone"]
        luna = requests[f"{LIVE.luna_endpoint}/openai/v1/decisions"]
        self.assertEqual(decision["state"], luna["input"])
        self.assertEqual(decision["state"], EXAMPLES["billing"]["text"])
        self.assertEqual((decision["model"], luna["model"]), ("my-decision", "my-luna"))
        self.assertEqual(decision["questions"]["queue"], {
            "type": "choice", "instructions": QUESTION, "criteria": ROUTES,
        })
        self.assertEqual(luna["questions"], [{
            "type": "choice", "name": "queue", "instructions": QUESTION,
            "choices": [{"value": key, "description": text} for key, text in ROUTES.items()],
        }])
        for key, fixture in (("decision", MICROSOFT_RESPONSE), ("luna", LUNA_RESPONSE)):
            self.assertEqual(results[key]["choice"], "billing")
            self.assertEqual(results[key]["probabilities"], PROBABILITIES)
            self.assertEqual(results[key]["usage"], fixture["usage"])
            self.assertGreaterEqual(results[key]["latency_ms"], 0)

    async def test_failed_or_unusable_lane_leaves_other_lane_intact(self):
        for code, payload, expected in (
            (404, {"error": {"message": "sensitive upstream message"}}, "HTTP 404"),
            (200, {"answers": [{"type": "refusal", "name": "queue"}]}, "refused"),
            (200, {"answers": [{"type": "choice", "name": "queue", "choice": "billing"}]}, "invalid"),
        ):
            with self.subTest(expected=expected), self.assertLogs("app.service", level="WARNING"):
                def handler(request):
                    if request.url.path.endswith("/systemone"):
                        return httpx.Response(200, json=MICROSOFT_RESPONSE)
                    return httpx.Response(code, json=payload)

                results = await self.run_comparison(handler)
                self.assertEqual(results["decision"]["choice"], "billing")
                self.assertIn(expected, results["luna"]["error"])
                self.assertNotIn("sensitive upstream message", results["luna"]["error"])

    async def test_missing_managed_identity_never_calls_foundry(self):
        def unexpected_request(_):
            self.fail("An unauthenticated request should not be sent")

        with self.assertLogs("app.service", level="WARNING"):
            result = await self.run_comparison(
                unexpected_request, token_error=CredentialUnavailableError("No identity.")
            )
        self.assertIn("Managed identity", result["decision"]["error"])
        self.assertIn("Managed identity", result["luna"]["error"])
