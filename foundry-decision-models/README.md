# Foundry decision models

Compare **Microsoft-Decision-1.1** with **GPT-6 Luna** on support-ticket routing.
Choose **Run all 10 tickets** to compare both native decision APIs on the same
fictional examples. The two models run in parallel, each processing one ticket
at a time in the same order. A model can move to its next ticket without waiting
for the other model. Each answer appears as its model responds.
The table shows the ground-truth queue, each model's answer and Foundry
round-trip time, and whether the answer is correct. All ten tickets have
one expected queue.

Use the single-ticket comparison for queue probabilities, token usage (when
reported), and the human-review threshold. No tickets are routed.

[Open the live Azure demo](https://foundry-decision-models-demo.salmonpebble-f9021b7a.swedencentral.azurecontainerapps.io)
with the allowlisted Microsoft Entra account, or run the offline preview below.

## Run locally

Use Python 3.11 or later. No Azure credentials or deployments are needed for the
local preview. **Show all 10 sample tickets** and **Show sample results** use hand-authored probabilities
loaded into the browser; the preview does not call Foundry or report latency, usage, or cost. Reload
the tab after updating the preview so it picks up the new browser code.

```bash
cd foundry-decision-models
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
DECISION_DEMO_MODE=preview python -m uvicorn app.main:app --port 8000
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000).

## Use your existing Foundry deployments

Use the [Azure deployment guide](infra/README.md) to host the live demo on a
separate Azure Container Apps Express app with single-tenant Entra sign-in.
The backend uses a **managed identity** to invoke both existing deployments.
A laptop without an Azure managed identity can run preview only. There is no
Azure CLI credential or API key fallback.

Set `DECISION_DEMO_MODE=live` and pass the backend these environment variables
as needed. See [`.env.example`](.env.example) for a template; it is not loaded
automatically.

| Variable | Purpose |
| --- | --- |
| `FOUNDRY_PROJECT_URL` | Existing project URL. The backend derives the resource name from it. Not needed when both resource roots are explicitly configured. |
| `DECISION_ENDPOINT` | Optional resource root override; defaults to `https://<resource>.services.ai.azure.com`. |
| `LUNA_ENDPOINT` | Optional resource root override; defaults to `https://<resource>.openai.azure.com`. |
| `DECISION_DEPLOYMENT` | Deployment name, defaults to `Decision-1.1`. |
| `LUNA_DEPLOYMENT` | Deployment name, defaults to `gpt-6-luna`. |
| `AZURE_CLIENT_ID` | Client ID for a user-assigned managed identity. Leave unset for system-assigned identity. |

The deployment guide provisions hosting, not model deployments. In live mode
you can also enter a custom ticket (there is no ground truth for custom text).
Use fictional text; a single comparison makes two billable requests and the
ten-ticket suite makes twenty.

## How to read the comparison

- Microsoft-Decision-1.1 receives a `choice` question at
  `/providers/microsoft/v1/systemone`; GPT-6 Luna receives the same question at
  `/openai/v1/decisions`. This is a comparison of native decisions, not a
  comparison against prompted JSON from the Responses API.
- The policy uses the **probability of the selected queue** on both sides, not
  Luna's separate `confidence` field. At or above the threshold it displays
  **Auto-route**; below it, **Human review**. Moving the slider runs no inference.
  The example label is a reference, not an instruction sent to the models.
- In live mode, each panel shows its own Foundry round-trip time in
  milliseconds. The batch summarizes median round-trip time and faster
  counts across tickets for which both models returned a timing. The timer
  starts independently for each HTTP call and ends once its complete body
  arrives. Batch totals use the shared start after token acquisition and
  stop when each model finishes its last ticket; browser time is excluded.
  Below the tickets, a bar chart compares both totals. It shows the time
  difference and percentage saved only if both models return a timed answer
  to every ticket. The ten fictional examples
  are a demo, not a benchmark; results vary by run.
  Preview and failed requests do not produce comparative timing.
- After a complete live batch, a second chart compares **estimated model
  inference cost in USD**. The app sums the API-reported token counts for each
  model and applies the rates below. The percentage is the difference divided
  by the higher estimate. Both models must return decisions with the required
  usage for all ten tickets; missing usage is not treated as free. Unreported
  output usage does not affect Decision's estimate because its output is free.

### Pricing snapshot

The app pins Microsoft Foundry **Global Standard pay-as-you-go** list rates,
checked **2026-11-19**. This demo makes individual online requests, not Azure
Batch API requests. Rates are USD per million tokens:

| Model | Input | Cached input | Cache writes | Output |
| --- | ---: | ---: | ---: | ---: |
| [Microsoft-Decision-1.1](https://commandline.microsoft.com/microsoft-decision-model-ga/#pricing) | $0.042 | — | — | Free |
| [GPT-6 Luna (short context)](https://azure.microsoft.com/en-us/blog/gpt-6-astra-sol-and-luna-for-production-agents-in-microsoft-foundry/) | $0.10 | $0.01 | $0.125 | $0.50 |

Luna's cache reads and writes are included in reported input tokens and priced
separately, not counted again at the regular rate. The demo does not request
extended cache retention. If a counter is omitted for a request with fewer than
[1,024 input tokens](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/prompt-caching),
that counter is zero for this estimate. The estimate excludes hosting, taxes,
and negotiated discounts; it is not an invoice amount. Update
[`static/pricing-v1.js`](static/pricing-v1.js) when refreshing the rate snapshot.

See the [GA announcement](https://commandline.microsoft.com/microsoft-decision-model-ga/),
[Microsoft Decision API guide](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision),
and [Azure OpenAI Decisions API guide](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/decisions).
If Luna returns `404` in live mode, check both the deployment name and the
Decisions API regional rollout in that guide.

## Validate

From `foundry-decision-models/`, with the requirements installed:

```bash
python -m unittest discover -s tests
node --test tests/frontend.test.mjs
```

The backend tests stub the HTTP transport and managed credential; no Azure
requests are made.
