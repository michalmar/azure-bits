"""Administrative setup for the demo's own Search service, not the web workload."""

import argparse
import json
import sys
import time
from pathlib import Path

import httpx
from azure.identity import AzureCliCredential

from .retrieval import (
    API_VERSION, GRAPH_INDEX, INDEX, KNOWLEDGE_BASE, SCOPE, SOURCE,
    graph_path, graph_request, graph_result, retrieval_request, retrieval_result, search_endpoint,
)
from .scenario import DOCUMENTS, sample_result

FIELDS = ("id", "title", "content")
EDGE_FIELDS = {
    "assertionIdField": "id", "factIdField": "fact_id",
    "subjectField": "subject", "predicateField": "predicate", "objectField": "object",
    "objectStringField": "object_string", "objectDoubleField": "object_double",
    "objectBoolField": "object_bool", "objectDateTimeField": "object_datetime",
    "subjectTypeField": "subject_type", "subjectIdField": "subject_id",
    "objectTypeField": "object_type", "objectIdField": "object_id",
    "sourceChunkIdField": "chunk_id", "sourceParentIdField": "parent_id", "graphNameField": "graph_name",
    "subjectIdDisplayNameField": "subject_display_name", "objectIdDisplayNameField": "object_display_name",
    "confidenceField": "confidence", "subjectConfidenceField": "subject_confidence",
    "predicateConfidenceField": "predicate_confidence", "objectConfidenceField": "object_confidence",
}
EDGE_TYPES = {
    "object_double": "Edm.Double", "object_bool": "Edm.Boolean", "object_datetime": "Edm.DateTimeOffset",
    "confidence": "Edm.Double", "subject_confidence": "Edm.Double",
    "predicate_confidence": "Edm.Double", "object_confidence": "Edm.Double",
}
EDGE_SORTABLE = {"id", "subject", "object", "object_double", "subject_id", "object_id", "graph_name"}
EDGE_FACETABLE = {"subject", "predicate", "object", "object_string", "object_double",
                  "subject_type", "object_type", "subject_id", "object_id", "graph_name"}
EDGE_NOT_FILTERABLE = {"chunk_id", "parent_id", "subject_display_name", "object_display_name",
                       "confidence", "subject_confidence", "predicate_confidence", "object_confidence"}


def graph_definition():
    return {
        "name": GRAPH_INDEX,
        "fields": [{
            "name": name, "type": EDGE_TYPES.get(name, "Edm.String"), "key": name == "id",
            "searchable": False, "filterable": name not in EDGE_NOT_FILTERABLE, "retrievable": True,
            "sortable": name in EDGE_SORTABLE, "facetable": name in EDGE_FACETABLE,
        } for name in EDGE_FIELDS.values()],
        "graphProfile": {"kind": "edgeList", "fields": EDGE_FIELDS, "provenanceIndexName": INDEX},
    }


def validated_edges(model_edges=None):
    expected = {(doc["id"], *edge) for doc in DOCUMENTS for edge in doc["edges"]}
    if model_edges is not None:
        supplied = {(row["source_id"], row["predicate"], row["subject"], row["object"]) for row in model_edges}
        if supplied != expected or len(model_edges) != len(expected):
            raise ValueError("Extraction did not match the reviewed corpus relationships and citations.")
        expected = supplied
    for doc_id, predicate, subject, target in sorted(expected):
        yield doc_id, predicate, subject, target


def graph_edges(model_edges=None):
    rows = []
    for i, (doc_id, predicate, subject, target) in enumerate(validated_edges(model_edges)):
        subject_type = "Supplier" if predicate == "supplies" else "Product"
        subject_id = f"{subject_type}:{subject}"
        component_id = f"Component:{target}"
        rows.append({
            "id": f"edge-{i}", "fact_id": f"fact-{i}", "graph_name": "supply-impact",
            "subject": subject_id, "predicate": predicate, "object": component_id,
            "subject_type": subject_type, "subject_id": subject_id, "object_type": "Component",
            "object_id": component_id, "subject_display_name": subject, "object_display_name": target,
            "chunk_id": doc_id, "parent_id": doc_id,
        })
    return rows


def seed(client, model_edges=None):
    def request(method, path, body=None, allow_missing=False):
        response = client.request(method, path, params={"api-version": API_VERSION}, json=body)
        if response.status_code == 404 and allow_missing:
            return None
        if response.is_error:
            # Setup responses may contain useful preview API and deployment compatibility details.
            raise RuntimeError(f"{method} {path}: HTTP {response.status_code}: {response.text[:1200]}")
        return response

    edges = graph_edges(model_edges)
    if request("GET", f"/indexes/{INDEX}", allow_missing=True) is None:
        request("PUT", f"/indexes/{INDEX}", {
            "name": INDEX, "fields": [
                {"name": "id", "type": "Edm.String", "key": True, "filterable": True},
                {"name": "title", "type": "Edm.String", "searchable": True},
                {"name": "content", "type": "Edm.String", "searchable": True},
            ],
        })
    if request("GET", f"/indexes('{GRAPH_INDEX}')", allow_missing=True) is None:
        request("PUT", f"/indexes('{GRAPH_INDEX}')", graph_definition())
    for index, records in ((INDEX, [{field: doc[field] for field in FIELDS} for doc in DOCUMENTS]),
                           (GRAPH_INDEX, edges)):
        upload = request("POST", f"/indexes/{index}/docs/index", {
            "value": [{"@search.action": "upload", **record} for record in records],
        }).json()["value"]
        if len(upload) != len(records) or not all(item["status"] for item in upload):
            raise RuntimeError(f"Azure Search did not accept all records for {index}.")
    request("PUT", f"/knowledgesources/{SOURCE}", {
        "name": SOURCE, "kind": "searchIndex",
        "searchIndexParameters": {"searchIndexName": INDEX, "sourceDataFields": [{"name": field} for field in FIELDS]},
    })
    request("PUT", f"/knowledgebases/{KNOWLEDGE_BASE}", {
        "name": KNOWLEDGE_BASE, "knowledgeSources": [{"name": SOURCE}],
        "models": [{"kind": "microsoftRetriever1"}],
        "retrievalReasoningEffort": {"kind": "minimal"}, "outputMode": "extractiveData",
    })

    def cited_paths(result):
        titles = {doc["id"]: doc["title"] for doc in result["sources"]}
        return {
            (path["supplier"], path["component"], path["product"]): {titles[ref] for ref in path["sourceIds"]}
            for path in result["paths"]
        }

    expected_paths = cited_paths(sample_result()["graph"])
    deadline = time.monotonic() + 90
    while True:
        graph_response = request("POST", graph_path(GRAPH_INDEX), graph_request())
        graph = graph_result(graph_response.json())
        actual_paths = cited_paths(graph)
        if (graph_response.status_code == 200 and not graph.get("error")
                and actual_paths.keys() == expected_paths.keys()
                and all(sources <= actual_paths[path] for path, sources in expected_paths.items())):
            break
        if time.monotonic() >= deadline:
            raise RuntimeError(f"Graph smoke test did not return the expected cited paths: {actual_paths}")
        time.sleep(5)
    response = request("POST", f"/knowledgebases/{KNOWLEDGE_BASE}/retrieve", retrieval_request())
    retrieval = retrieval_result(response.json(), response.status_code == 206)
    expected_sources = {doc["id"] for doc in sample_result()["graph"]["sources"]}
    if retrieval.get("error") or not expected_sources <= {doc["id"] for doc in retrieval["sources"]}:
        raise RuntimeError("Retriever smoke test did not return confirmed Microsoft-Retriever-1 activity and all three supporting documents.")
    print(GRAPH_INDEX)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--search-endpoint", required=True, type=search_endpoint)
    parser.add_argument("--model-edges", type=Path, help="Optional GPT-6 Luna output. Mismatches fail setup.")
    args = parser.parse_args()
    with AzureCliCredential() as credential, httpx.Client(
        base_url=args.search_endpoint, timeout=100, trust_env=False,
        headers={"Authorization": f"Bearer {credential.get_token(SCOPE).token}"},
    ) as client:
        try:
            model_edges = json.loads(args.model_edges.read_text(encoding="utf-8"))["edges"] if args.model_edges else None
            seed(client, model_edges)
        except (RuntimeError, httpx.HTTPError, KeyError, ValueError) as exc:
            sys.exit(str(exc))


if __name__ == "__main__":
    main()
