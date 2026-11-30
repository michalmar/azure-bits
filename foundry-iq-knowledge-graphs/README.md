# Foundry IQ: knowledge graphs and agentic retrieval

Investigate a fictional supplier outage. Follow **Aurelia Ceramics → C-17 ←
RidgeSense R2 / FrostTrack F4** across three documents, and inspect the
evidence found by a separate agentic retrieval request. The six [fictional
documents](data/documents.json) include distractors about a similar component
and a service bulletin which mentions the right supplier but proves no
dependency.

| Mode | Entity graph | Agentic retrieval |
| --- | --- | --- |
| **Sample** | Local traversal of explicitly annotated relationships in the fictional corpus. | Illustrative subqueries and source evidence; not a recording or measurement of the model. |
| **Live** | Source-linked assertions are pushed into a Foundry IQ edge-list graph index. A fixed GQL traversal returns product paths and hydrated source documents. | A separate knowledge base queries the same document text with Microsoft-Retriever-1 at Minimal reasoning effort. The UI confirms model execution only from successful service-reported planning activity. |

GPT-6 Luna can prepare assertions using [the ontology](data/ontology.json)
and the text documents. Setup checks its output against the reviewed
relationships before upload. This is a bring-your-own graph, not managed
Foundry IQ extraction from Blob. The app does not synthesize a final
narrative or claim the retriever traverses the graph. The two live calls run
in parallel, and either can fail independently without sample fallback.

**[Open the live demo](https://foundry-iq-knowledge-graphs-demo.mangoplant-89bf92cc.swedencentral.azurecontainerapps.io/)** (Entra allowlist). The deployed
app's managed identity returned both product paths with citations and confirmed
Microsoft-Retriever-1 planning. GPT-6 Luna produced the five reviewed graph
assertions. A complete interactive run under the designated reader identity
still requires the reader to sign in and choose **Run live in Azure**.

## Run locally

Requires Python 3.13 or a compatible later version. No Azure credentials,
inference calls, outbound API requests, or services are required for sample
mode.

```bash
cd foundry-iq-knowledge-graphs
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8766
```

Open [localhost:8766](http://127.0.0.1:8766) and choose **Show sample results**.
One run fills both tabs. **Entity graph** highlights two product paths through
`C-17`. Click an assembly-record citation for the source passage or expand
**View graph query (GQL)**. **Agentic retrieval** shows the subqueries and
retrieved passages; sample subqueries are labeled as illustrative.

The diagram shows all seeded nodes and directed edges, including the separate
`C-19` branch, before either run. It is the graph loaded during setup, not the
result of fetching every edge from Azure. In a live run, expand either
**Raw Foundry IQ … response** panel to inspect the JSON body behind that view:
GQL rows and provenance for the graph, and service activity, references and
extractive passages for retrieval. The panels reformat JSON without selecting
or rewriting fields; they do not include request headers or credentials.
Sample runs have no upstream JSON. No Foundry Agent Service agent or
post-retrieval LLM is used.

```bash
python -m unittest discover -s tests -v
```

## Configure and deploy

The [Terraform and deployment runbook](infra/README.md) covers the Azure
foundation, model selection, private corpus upload, and Entra reader access.
The installed app must use a user-assigned managed identity for Azure
requests. `AZURE_CONFIG_DIR` / `AZD_CONFIG_DIR` apply to administrative
commands only. The hosted demo requires an explicitly allowlisted Entra reader.

## Sources

- [Microsoft Foundry Ignite announcement, Nov 24, 2026](https://devblogs.microsoft.com/foundry/whats-new-in-microsoft-foundry-ignite-2026/#foundry-iq:-knowledge-graphs-and-agentic-retrieval-(preview))
- Microsoft Learn: [Edge-list graph index API](https://learn.microsoft.com/rest/api/searchservice/indexes/create-or-update?view=rest-searchservice-2026-11-01-preview&preserve-view=true#searchservicecreateorupdategraphindex),
  [GQL and provenance API](https://learn.microsoft.com/rest/api/searchservice/documents/graph?view=rest-searchservice-2026-11-01-preview),
  [Microsoft-Retriever-1 configuration and activity](https://learn.microsoft.com/azure/search/agentic-retrieval-how-to-use-microsoft-retriever),
  and [regional support](https://learn.microsoft.com/azure/search/search-region-support#microsoft-retriever-1).
