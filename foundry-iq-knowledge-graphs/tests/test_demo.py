import json
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from app.main import create_app
from app.retrieval import RETRIEVER, graph_result, retrieval_request, retrieval_result, run_live
from app.scenario import QUESTION, sample_result
from app.seed import graph_edges


class DemoTests(unittest.TestCase):
    def test_preview_follows_two_hops_and_cites_each_document(self):
        result = sample_result()
        self.assertEqual(result["mode"], "sample")
        self.assertEqual({
            (path["product"], path["component"], tuple(path["sourceIds"]))
            for path in result["graph"]["paths"]
        }, {
            ("RidgeSense R2", "C-17", ("supplier-notice", "ridge-bom")),
            ("FrostTrack F4", "C-17", ("supplier-notice", "frost-bom")),
        })
        self.assertEqual({source["id"] for source in result["graph"]["sources"]},
                         {"supplier-notice", "ridge-bom", "frost-bom"})

    def test_preview_and_bootstrap_do_not_allow_live_runs(self):
        with patch.dict("os.environ", {}, clear=True), TestClient(create_app()) as client:
            config = client.get("/api/config").json()
            self.assertFalse(config["live"])
            self.assertIn(["requires", "DockPulse D1", "C-19"], config["edges"])
            self.assertNotIn("upstream", client.get("/api/sample").json()["graph"])
            self.assertEqual(client.post("/api/live").status_code, 503)
        with patch.dict("os.environ", {"APP_ENV": "production"}, clear=True), TestClient(create_app()) as client:
            self.assertEqual(client.get("/healthz").status_code, 200)
            self.assertEqual(client.get("/api/sample").status_code, 503)
            self.assertEqual(client.put("/_publish/blobs/index.html").status_code, 404)

    def test_graph_uses_hydration_for_row_citations(self):
        payload = {
            "value": [{
                "product": "Product:RidgeSense R2", "component": "Component:C-17",
                "supplier": "Supplier:Aurelia Ceramics",
                "@search.graphProvenance": {"evidence": [{"chunkId": "c1", "edgeId": "e1"}]},
            }],
            "@search.graphProvenanceDocuments": {
                "c1": {"content": "Service-provided text.", "title": "Assembly record | RidgeSense R2"},
                "unrelated": {"content": "Unrelated"},
            },
        }
        result = graph_result(payload)
        self.assertEqual(result["paths"][0]["supplier"], "Aurelia Ceramics")
        self.assertEqual(result["paths"][0]["sourceIds"], ["c1"])
        self.assertEqual(result["sources"], [
            {"id": "c1", "title": "Assembly record | RidgeSense R2", "text": "Service-provided text."},
        ])
        payload["@search.graphProvenanceDocuments"] = {}
        self.assertIn("error", graph_result(payload))

    def test_graph_index_edges_join_on_component_id_and_reject_unreviewed_model_output(self):
        edges = graph_edges()
        joined = [edge for edge in edges if edge["object_id"] == "Component:C-17"]
        self.assertEqual(len(joined), 3)
        self.assertEqual({edge["chunk_id"] for edge in joined}, {"supplier-notice", "ridge-bom", "frost-bom"})
        with self.assertRaises(ValueError):
            graph_edges([{"source_id": "dock-bom", "predicate": "requires",
                          "subject": "DockPulse D1", "object": "C-17"}])

    def test_planner_confirmation_requires_completed_model_activity(self):
        self.assertEqual(retrieval_request()["intents"], [{"type": "semantic", "search": QUESTION}])
        step = {"type": "modelQueryPlanning", "model": {"modelName": RETRIEVER}}
        document = {"ref_id": 0, "content": "A retrieved title\r\nThe original passage."}
        payload = {
            "activity": [step],
            "response": [{"content": [{"type": "text", "text": json.dumps([document])}]}],
            "references": [{"id": "0", "docKey": "document-1", "sourceData": None}],
        }
        self.assertEqual(retrieval_result(payload)["sources"], [
            {"id": "document-1", "title": "A retrieved title", "text": "The original passage."},
        ])
        self.assertNotIn("error", retrieval_result(payload))
        self.assertIn("HTTP 206", retrieval_result(payload, partial=True)["error"])
        step["error"] = {"message": "planner failed"}
        self.assertIn("did not confirm", retrieval_result(payload)["error"])


class LiveBoundaryTests(unittest.IsolatedAsyncioTestCase):
    async def test_graph_failure_keeps_live_retrieval_and_never_uses_sample(self):
        class Credential:
            async def get_token(self, scope):
                return type("Token", (), {"token": "test-token"})()

        def respond(request):
            self.assertEqual(request.headers["Authorization"], "Bearer test-token")
            self.assertEqual(request.url.params["api-version"], "2026-11-01-preview")
            if request.url.path.endswith("search.graph"):
                return httpx.Response(403, json={"error": {"message": "Denied"}})
            return httpx.Response(200, json={
                "activity": [{"type": "modelQueryPlanning", "model": {"modelName": RETRIEVER}}],
                "references": [{"sourceData": {"id": "c1", "content": "Azure response"}}],
            })

        client = httpx.AsyncClient(base_url="https://example.test", transport=httpx.MockTransport(respond))
        with patch("app.retrieval.httpx.AsyncClient", return_value=client):
            result = await run_live("https://example.test", "graph-index", Credential())
        self.assertEqual(result["mode"], "live")
        self.assertEqual(result["graph"]["paths"], [])
        self.assertIn("HTTP 403", result["graph"]["error"])
        self.assertNotIn("upstream", result["graph"])
        self.assertEqual(result["retrieval"]["sources"][0]["text"], "Azure response")
        self.assertEqual(result["retrieval"]["upstream"]["body"]["references"][0]["sourceData"]["id"], "c1")

    async def test_preserves_partial_json_body_without_headers(self):
        class Credential:
            async def get_token(self, scope):
                return type("Token", (), {"token": "test-token"})()

        payload = {"value": [], "@search.graphDiagnostics": [{"message": "Service diagnostic"}]}
        client = httpx.AsyncClient(
            base_url="https://example.test",
            transport=httpx.MockTransport(lambda request: httpx.Response(
                206, json=payload if request.url.path.endswith("search.graph") else {"activity": []},
                headers={"Set-Cookie": "not-forwarded"},
            )),
        )
        with patch("app.retrieval.httpx.AsyncClient", return_value=client):
            result = await run_live("https://example.test", "graph-index", Credential())
        self.assertEqual(result["graph"]["upstream"], {"status": 206, "body": payload})
        self.assertIn("HTTP 206", result["graph"]["error"])
