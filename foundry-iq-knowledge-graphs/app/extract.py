"""Optionally prepare graph assertions with GPT-6 Luna from an Azure workload."""

import argparse
import json
import os
import re
from pathlib import Path

import httpx
from azure.identity import ManagedIdentityCredential

from .scenario import DOCUMENTS

ONTOLOGY = Path(__file__).resolve().parents[1] / "data" / "ontology.json"
SCOPE = "https://cognitiveservices.azure.com/.default"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--endpoint", required=True, help="Approved Foundry Azure OpenAI origin")
    parser.add_argument("--deployment", default="gpt-6-luna")
    args = parser.parse_args()
    endpoint = args.endpoint.rstrip("/")
    if not re.fullmatch(r"https://[a-z][a-z0-9-]+\.openai\.azure\.com", endpoint):
        parser.error("--endpoint must be an Azure OpenAI HTTPS origin")
    documents = [{key: doc[key] for key in ("id", "title", "content")} for doc in DOCUMENTS]
    with ManagedIdentityCredential(client_id=os.environ["AZURE_CLIENT_ID"]) as credential:
        token = credential.get_token(SCOPE).token
        response = httpx.post(
            f"{endpoint}/openai/v1/responses", timeout=100, trust_env=False,
            headers={"Authorization": f"Bearer {token}"},
            json={
                "model": args.deployment, "store": False,
                "instructions": (
                    "Extract only explicit supplies and requires relationships. Use exact source document IDs "
                    "and entity names. Do not infer edges from comparisons, mentions, or negations. "
                    "Return a JSON object with an edges array, each item having source_id, predicate, subject, and object."
                ),
                "input": "Use this JSON input and return JSON:\n" + json.dumps(
                    {"ontology": json.loads(ONTOLOGY.read_text(encoding="utf-8")), "documents": documents},
                    ensure_ascii=False,
                ),
                "text": {"format": {"type": "json_object"}},
                "max_output_tokens": 4000,
            },
        )
    if response.is_error:
        parser.exit(1, f"Azure OpenAI extraction failed (HTTP {response.status_code}).\n")
    body = response.json()
    output = "".join(part["text"] for item in body.get("output", [])
                     for part in item.get("content", []) if part["type"] == "output_text")
    if body.get("status") != "completed" or not output:
        parser.exit(1, "Azure OpenAI extraction did not complete.\n")
    print(json.dumps(json.loads(output), ensure_ascii=False))


if __name__ == "__main__":
    main()
