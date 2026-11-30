import asyncio
import json
import logging
import re

import httpx
from azure.core.exceptions import AzureError

from .scenario import GQL, QUESTION

API_VERSION = "2026-11-01-preview"
SCOPE = "https://search.azure.com/.default"
INDEX = "supply-impact-docs"
SOURCE = "supply-impact-index"
KNOWLEDGE_BASE = "supply-impact-retriever"
GRAPH_INDEX = "supply-impact-graph"
RETRIEVER = "microsoft-retriever-1"
LOGGER = logging.getLogger(__name__)


def graph_request():
    return {
        "gql": GQL,
        "provenance": {
            "kind": "hydrate",
            "maxEvidencePerRow": 10,
            "hydrateDocuments": {"select": "id,title,content"},
        },
    }


def retrieval_request():
    return {
        "intents": [{"type": "semantic", "search": QUESTION}],
        "retrievalReasoningEffort": {"kind": "minimal"},
        "outputMode": "extractiveData",
        "includeActivity": True,
        "maxRuntimeInSeconds": 60,
    }


def graph_result(payload):
    hydrated = payload.get("@search.graphProvenanceDocuments", {})
    paths = []
    sources = {}
    for row in payload["value"]:
        provenance = row.get("@search.graphProvenance") or {}
        source_ids = []
        for item in provenance.get("evidence", []):
            source_id = item.get("chunkId")
            if not source_id or source_id in source_ids:
                continue
            doc = hydrated.get(source_id)
            if not doc or not doc.get("content"):
                continue
            sources[source_id] = {
                "id": source_id, "title": doc.get("title") or source_id,
                "text": doc["content"],
            }
            source_ids.append(source_id)
        paths.append({**{key: row[key].removeprefix(f"{key.title()}:")
                         for key in ("supplier", "component", "product")},
                      "sourceIds": source_ids})
    result = {"paths": paths, "sources": list(sources.values()), "query": GQL}
    if any(not path["sourceIds"] for path in paths):
        result["error"] = "Foundry IQ returned a path without hydrated supporting evidence."
    return result


def retrieval_result(payload, partial=False):
    plan = []
    model = None
    for step in payload.get("activity") or []:
        kind = step["type"]
        details = []
        if kind == "modelQueryPlanning":
            name = (step.get("model") or {}).get("modelName")
            if name:
                details.append(name)
            if step.get("error"):
                details.append("Planning failed")
            elif name == RETRIEVER:
                model = name
        args = step.get("searchIndexArguments") or {}
        if args.get("search"):
            details.append(args["search"])
        if isinstance(step.get("count"), int):
            details.append(f"{step['count']} matches")
        plan.append({"type": kind, "detail": " | ".join(details)})

    sources = {}
    reference_ids = {}
    for ref in payload.get("references") or []:
        data = ref.get("sourceData") or {}
        doc_id = data.get("id") or ref.get("docKey")
        if doc_id and ref.get("id") is not None:
            reference_ids[str(ref["id"])] = doc_id
        if doc_id and data.get("content"):
            sources[doc_id] = {"id": doc_id, "title": data.get("title") or doc_id, "text": data["content"]}

    # Extractive payloads may carry the indexed values in response[].content[].text.
    for message in payload.get("response") or []:
        for part in message.get("content") or []:
            if part.get("type") != "text":
                continue
            text = part.get("text", "")
            try:
                rows = json.loads(text)
            except json.JSONDecodeError:
                continue
            for row in rows if isinstance(rows, list) else []:
                if not isinstance(row, dict) or not row.get("content"):
                    continue
                doc_id = row.get("id") or reference_ids.get(str(row.get("ref_id")))
                if doc_id and doc_id not in sources:
                    title, separator, passage = row["content"].partition("\n")
                    combined = bool(separator and not row.get("id"))
                    sources[doc_id] = {
                        "id": doc_id, "title": row.get("title") or (title.strip() if combined else doc_id),
                        "text": passage if combined else row["content"],
                    }

    result = {"sources": list(sources.values()), "activity": plan, "model": model}
    if partial:
        result["error"] = "Foundry IQ returned partial retrieval results (HTTP 206)."
    elif model != RETRIEVER:
        result["error"] = "Foundry IQ activity did not confirm Microsoft-Retriever-1 planning."
    elif not sources and (payload.get("references") or []):
        result["error"] = "Foundry IQ returned references without usable source text."
    return result


def search_endpoint(value):
    if not re.fullmatch(r"https://[a-z][a-z0-9-]+\.search\.windows\.net", value):
        raise ValueError("SEARCH_ENDPOINT must be a public Azure Search HTTPS origin")
    return value


def graph_path(index):
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{1,127}", index):
        raise ValueError("GRAPH_INDEX_NAME is invalid")
    return f"/indexes('{index}')/docs/search.graph"


async def run_live(endpoint, index, credential):
    async with httpx.AsyncClient(base_url=endpoint, timeout=70, trust_env=False) as client:
        async def step(path, request, parse, empty):
            upstream = {}
            try:
                token = await credential.get_token(SCOPE)
                response = await client.post(path, params={"api-version": API_VERSION}, json=request,
                                             headers={"Authorization": f"Bearer {token.token}"})
                response.raise_for_status()
                payload = response.json()
                upstream = {"upstream": {"status": response.status_code, "body": payload}}
                return {**parse(payload, response.status_code == 206), **upstream}
            except httpx.HTTPStatusError as exc:
                status = exc.response.status_code
                LOGGER.warning("foundry_iq_request_failed path=%s status=%s", path, status)
                return {**empty, "error": f"Foundry IQ request failed (HTTP {status})."}
            except (AzureError, httpx.RequestError, ValueError, KeyError, TypeError, AttributeError) as exc:
                LOGGER.warning("foundry_iq_request_failed path=%s type=%s", path, type(exc).__name__)
                return {**empty, **upstream,
                        "error": "Foundry IQ credentials, connection, or response were unavailable."}

        graph, retrieval = await asyncio.gather(
            step(graph_path(index), graph_request(), lambda payload, partial: {
                **graph_result(payload),
                **({"error": "Foundry IQ returned partial graph results (HTTP 206)."}
                   if partial else {}),
            }, {"paths": [], "sources": [], "query": GQL}),
            step(f"/knowledgebases/{KNOWLEDGE_BASE}/retrieve", retrieval_request(),
                 retrieval_result,
                 {"sources": [], "activity": [], "model": None}),
        )
    return {"mode": "live", "graph": graph, "retrieval": retrieval}
