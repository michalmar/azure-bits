# AI Gateway governance: governed meeting-notes summarizer

A small, developer-friendly demo showing that
[Azure API Management AI Gateway](https://learn.microsoft.com/azure/api-management/ai-gateway-overview)
is a governance layer, not just a smart proxy. A meeting-notes summarizer runs the same use case two ways:

1. **Direct baseline.** The app calls `gpt-6.1-sol` directly with Entra ID. No limits, no audit,
   no fallback.
2. **Via AI Gateway.** The app calls a gateway model alias for the same `gpt-6.1-sol` deployment, using a
   managed identity. The gateway enforces a per-identity request rate limit on that alias. When the
   gateway denies the large model, the app switches to the small model (`gpt-6-luna`) and still returns a summary.

**Who does what:** the **gateway decides**. It returns HTTP 429 with the policy reason. The **app switches**
by calling the fallback alias. The gateway's native Fallback policy is a circuit breaker for backend
failures, so it does not reroute a request that a limit policy denied.

The **Run details** panel shows the outcome of every run:

- status
- requested and served model, with a fallback indicator
- policy decision, action, and who decided
- tokens, latency, and estimated cost
- the governance response headers
- links to the audit entries

The **Audit trail** shows every model call. Expanding an entry shows the request, the response headers, and the raw gateway error body.

```mermaid
flowchart LR
  UI[Browser UI] --> API[FastAPI backend]
  API -- "Entra ID (baseline)" --> AOAI[(Foundry demo-swe: gpt-6.1-sol)]
  API -- "Bearer: app managed identity" --> GW{{AI Gateway aigw-bits-swe-1124}}
  API -- "Bearer: burst managed identity" --> GW
  GW -- "alias demo-swe/gpt-6-1-sol<br/>requestRateLimit 2 / 60 s per identity" --> L[(gpt-6.1-sol)]
  GW -- "alias demo-swe/gpt-6-luna<br/>no policy" --> S[(gpt-6-luna)]
  API --> AUD[(audit.jsonl + in-memory trail)]
```

## Demo script

Wait about 60 seconds before steps 1 and 3 so that the rate-limit window starts empty.

| Step | Input | Expected Run details (measured on the live gateway) |
| --- | --- | --- |
| 0. Baseline | Path **Direct baseline**, preset **Request 1** | `served=gpt-6.1-sol-2026-09-29`, `policy=none (no gateway)`, about 540 tokens, about 5 s |
| 1. Policy pass | Path **Via AI Gateway**, preset **Request 1** (2 paragraphs) | `requested=demo-swe/gpt-6-1-sol`, `served=gpt-6.1-sol-…`, `policy=pass`, `action=none`, about 550 tokens, about 5 s, about $0.003 |
| 2. Policy violation | Via AI Gateway: click **Summarize** on Request 1 two more times quickly, then switch to preset **Request 2** (long transcript, about 3,550 input tokens) | First call: HTTP 429 `Rate limit is exceeded` from the gateway. Second call: `demo-swe/gpt-6-luna`. Final result: `served=gpt-6-luna-…`, `policy=request_rate_limited`, `action=fallback`, `switched by=app (on gateway 429)`, `FALLBACK` flag, and two audit IDs |
| 3. Rate limit | **Run burst** with 6 parallel requests | The burst targets the limited Sol alias with identity `demo-azure-bits-burst`. Measured on the replacement: 3 × 200, 3 × 429, each with the same normalized error. The control request with identity `demo-azure-bits` still returns 200 if its own rate-limit window is clear |

Measured difference for the long transcript: on Sol about 4,700 tokens, 17–20 s, and $0.012–0.020;
after the fallback on Luna about 4,000 tokens, about 5 s, and about $0.0006. Each value is a single
observation, not a benchmark.

### Fairness of the comparison

Both tiers receive **the same input text**. Both models are reasoning models: they get
`reasoning_effort=low` and their default temperature, because they reject any other temperature.
The output caps (`max_completion_tokens`) include reasoning tokens. The baseline and the gateway's
primary alias use the same `gpt-6.1-sol` deployment. The difference is deliberate and visible
in the UI and in each audit entry (`promptProfile`):

- **Large / structured** (`gpt-6.1-sol`, max 2,500 completion tokens):
  „Jsi asistent pro shrnutí meeting notes. Vytvoř strukturované shrnutí: Kontext, Klíčová rozhodnutí,
  Akční položky s vlastníky a termíny, Rizika. Použij krátké věty, maximálně 8 bodů. Pokud něco chybí,
  explicitně to uveď jako ‘Nezadáno’."
- **Small / concise** (`gpt-6-luna`, max 1,200 completion tokens):
  „Shrň text do 3 krátkých odstavců: Co se řešilo, Co se rozhodlo, Co je další krok. Nepřidávej žádné
  vymyšlené detaily. Buď stručný."

The long-transcript preset starts with the limit-test instruction „Z tohoto textu vytvoř detailní zápis,
přepiš ho do přehledné struktury, navrhni alternativy a přidej doporučení." It is followed by a long
transcript sized to exceed a token policy reliably, if you add one (see step 3 of the gateway configuration).

## How the app interprets gateway answers

| Gateway answer on the primary alias | `policy` | `action` | Who switched |
| --- | --- | --- | --- |
| 200, response `model` is the large model | `pass` | `none` | — |
| 200, response `model` is the small model | `rerouted_by_gateway` | `fallback` | gateway |
| 429 that mentions tokens or has `remaining-tokens`/`consumed-tokens` headers | `token_limit_exceeded` | `fallback` | app, on gateway deny |
| 429 that mentions cost or budget | `cost_limit_exceeded` | `fallback` | app, on gateway deny |
| Any other 429 | `request_rate_limited` | `fallback` if listed in `FALLBACK_ON`, otherwise `reject` | app, on gateway deny |
| 400 content safety, 401, 403, 404, 5xx | specific code | `reject` | — |

`FALLBACK_ON` in `.env.example` includes `request_rate_limited`, because the primary alias in this setup
has only a request rate limit. Remove it to show a plain rejection instead of a fallback.

The app identifies the served model from the response `model` field, matching the longest
configured model ID first. Every rejection returned to the client has the same envelope (a real burst rejection):

```json
{
  "error": {
    "code": "request_rate_limited",
    "httpStatus": 429,
    "message": "Rate limit is exceeded. Try again in 30 seconds.",
    "retryAfterSeconds": 30,
    "source": "ai-gateway",
    "correlationId": "burst-af63ada5-1"
  }
}
```

The audit entry for the correlation ID keeps the original gateway body and headers as evidence.

## Configure the AI Gateway (Terraform)

`infra/gateway.tf` manages the dedicated AI Gateway `aigw-bits-swe-1124`
(resource group `rg-ai`, Sweden Central), its `default` workspace assets, and
the required role assignments. The resource type is `Microsoft.ApiManagement/aigateways`.
The existing Foundry account and deployments are referenced, not recreated.
`./scripts/deploy.sh` reconciles these resources before updating the app.

The provisioned configuration is:

1. **Model alias `demo-swe/gpt-6-1-sol` (primary, large).**
   - Backend model: provider `demo-swe`, deployment `gpt-6.1-sol`.
   - Inline policy **Request rate limit**: `2` calls per `60` seconds, counter key `identity`.
2. **Model alias `demo-swe/gpt-6-luna` (fallback, small).** Backend deployment `gpt-6-luna`, no policy.
3. **Optional: token limit for a length-based Request 2.** Add an inline **Token limit** to the Sol alias,
   for example `3000` tokens per minute. The short notes use about 550 tokens per run and the long
   transcript about 3,550 input tokens, so Request 2 then fails with `policy=token_limit_exceeded`
   instead of `request_rate_limited`. The app already falls back on both.
4. **Managed identities.** Both callers have **AI Gateway Models User** on the dedicated gateway.
   - `uami-aigw-governance-demo`: normal summarize calls and the burst control request.
   - `uami-aigw-governance-burst`: only the Request 3 burst.
   - The gateway's system-assigned identity has **Cognitive Services OpenAI User** on `demo-swe`.
   - No gateway API keys or Foundry API keys are used.
5. **Optional: observability.** Add a telemetry exporter, either Application Insights or OTLP. The gateway emits
   the `gen_ai_client_token_usage` metric with the attributes `gen_ai.request.model`, `gen_ai.response.model`,
   and `gen_ai.token.type`. The app sends `x-correlation-id` on every call so that you can join gateway
   telemetry to the app's audit entries. Example PromQL:

   ```promql
   sum by (gen_ai_request_model, gen_ai_response_model) (gen_ai_client_token_usage)
   ```

6. **Optional: gateway-native routing.** You can create a third alias with Sol at priority 0,
   Luna at priority 1, and a **Fallback** policy. Set `GATEWAY_PRIMARY_MODEL` to that alias.
   If the gateway serves the request from Luna, the app shows `policy=rerouted_by_gateway` and
   `switched_by=gateway`.

### Observed gateway behaviour

The following rate-limit behavior was verified on the replacement gateway:

- **The request rate limit is counted per managed identity.** A six-request burst returned three
  successful calls and three HTTP 429 responses, while the separate app-identity control returned 200.
- **A limit of "2 per 60 s" allowed about 3 calls** per identity before returning 429. Treat the limit as
  approximate and send one more request than the configured count.
- **The 429 body** is `{"statusCode": 429, "message": "Rate limit is exceeded. Try again in N seconds."}`
  with a `retry-after` header and no token headers. The app classifies it as `request_rate_limited`.
- **The burst control request consumes one of the app identity's slots.** Wait about 60 seconds after a burst
  before running step 1 again.
- **Model parameters:** `gpt-6.1-sol` and `gpt-6-luna` reject `max_tokens` and any non-default
  `temperature`. The app always sends `max_completion_tokens` and omits `temperature` when it is empty.

## Prerequisites

- Python 3.12 or later
- A managed-identity-enabled execution host with both user-assigned identities attached.
- The app identity needs **Cognitive Services OpenAI User** on `demo-swe`.
- The gateway configuration and identity grants above.
- Azure CLI signed in for administrative/deployment operations only.

## Configuration

Copy `.env.example` to `.env` and fill in `AZURE_CLIENT_ID` and `GATEWAY_BURST_CLIENT_ID`
from Terraform's `identity_client_id` and `burst_identity_client_id` outputs.
Use the returned `gateway_endpoint`; never construct the runtime hostname from the resource name.
An empty endpoint disables the gateway path; an empty burst client ID disables the burst.

| Variable | `.env.example` value | Purpose |
| --- | --- | --- |
| `FOUNDRY_OPENAI_ENDPOINT` | `https://demo-swe.openai.azure.com` | Direct baseline endpoint, called with Entra ID |
| `DIRECT_LARGE_DEPLOYMENT` | `gpt-6.1-sol` | Deployment used by the baseline |
| `GATEWAY_ENDPOINT` | Terraform `gateway_endpoint` | Assigned AI Gateway runtime URL. The app calls `/default/models/openai/v1/chat/completions` |
| `GATEWAY_PRIMARY_MODEL` / `GATEWAY_FALLBACK_MODEL` | `demo-swe/gpt-6-1-sol` / `demo-swe/gpt-6-luna` | Gateway aliases |
| `AZURE_CLIENT_ID` | Terraform `identity_client_id` | App managed identity used for the baseline and gateway calls |
| `GATEWAY_BURST_CLIENT_ID` | Terraform `burst_identity_client_id` | Separate managed identity used only for burst calls |
| `GATEWAY_APP_IDENTITY_NAME` / `GATEWAY_BURST_IDENTITY_NAME` | `demo-azure-bits` / `demo-azure-bits-burst` | Identity labels shown in the UI and audit trail |
| `GATEWAY_BURST_MODEL` | empty (primary alias) | Alias the burst targets |
| `FALLBACK_ON` | `token_limit_exceeded,cost_limit_exceeded,request_rate_limited` | Gateway decisions that trigger the fallback call |
| `LARGE_MODEL_ID` / `SMALL_MODEL_ID` | `gpt-6.1-sol` / `gpt-6-luna` | Prefixes used to identify the served model |
| `LARGE_MAX_OUTPUT_TOKENS` / `SMALL_MAX_OUTPUT_TOKENS` | `2500` / `1200` | Sent as `max_completion_tokens`; includes reasoning tokens |
| `LARGE_TEMPERATURE` / `SMALL_TEMPERATURE` | empty | Empty omits the parameter. Set it only for models that accept it |
| `LARGE_REASONING_EFFORT` / `SMALL_REASONING_EFFORT` | `low` / `low` | Empty omits the parameter |
| `*_PRICE_*_PER_1M` | Global Standard list prices in USD from the Azure Retail Prices API | Inputs for the cost estimate. Cache-write charges are not included |
| `AUDIT_LOG_PATH` | `logs/audit.jsonl` | Append-only audit file. Ignored by Git |

### Authentication note

All Azure workload access uses **managed identity**, including both gateway callers and
gateway-to-Foundry traffic. The backend sends `Authorization: Bearer <Entra token>` with
scope `https://azure-api.net/aigateway/.default` to the gateway and
`https://cognitiveservices.azure.com/.default` to Foundry. Token caches are separate
for each audience and caller. Tokens never reach the browser or audit trail.

The previous gateway used runtime API keys after an Entra error. Entra authentication
was verified working on the replacement on November 24, 2026; the deployed app no
longer has gateway-key secrets. The [current gateway contract](https://learn.microsoft.com/azure/ai-gateway/ai-gateway-resource)
uses Bearer authorization rather than the legacy `api-key` header.

## Run locally

Inference requires an identity-enabled Azure host. A macOS workstation has no
managed identity endpoint, and the app deliberately does not fall back to Azure CLI
credentials or API keys. Use the live demo for inference, or run these commands on
a host with both identities attached. Unit tests below run locally without Azure access.

```sh
export AZURE_CONFIG_DIR="$HOME/.azure-365"
export AZD_CONFIG_DIR="$HOME/.azd-365"

cd ai-gateway-governance
python3.12 -m venv .venv
.venv/bin/python -m pip install \
  --index-url https://packagefeedproxy.microsoft.io/pypi/simple \
  -r requirements.txt
cp .env.example .env   # then fill in the managed identity client IDs
set -a
source .env
set +a
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000>. The app has no sign-in. Keep it bound to `127.0.0.1`. Each summarize run
makes one or two billable model calls. A burst makes up to 21 very small calls.

Audit entries are also written to stdout and `logs/audit.jsonl`:

```sh
tail -f logs/audit.jsonl | python3 -m json.tool --json-lines
```

API endpoints for scripting:

| Method and path | Purpose |
| --- | --- |
| `GET /api/config` | Routes, prompts, prices, and samples. Never includes key values |
| `POST /api/summarize` `{ "text": "...", "path": "direct" \| "gateway" }` | Run details and summary |
| `POST /api/burst` `{ "count": 10 }` | Burst outcome and control request |
| `GET /api/audit`, `GET /api/audit/{correlationId}`, `DELETE /api/audit` | Audit trail |

## Validate

```sh
.venv/bin/python -m pytest -q
```

The tests mock both endpoints with `httpx.MockTransport`. They cover the following cases:

- managed-identity baseline and gateway auth, with separate audience/caller token caches
- gateway pass
- token-limit 429 followed by fallback to the small alias
- rate-limit 429 followed by fallback when `FALLBACK_ON` includes it
- reasoning-model parameters (`max_completion_tokens`, `reasoning_effort`, omitted temperature)
- reroute by the gateway
- the rate-limit error envelope
- burst requests plus the separate control identity
- 429 classification
- cost estimation
- input validation
- credentials never appearing in the audit trail or the API
- cutover configuration preserving reader auth while replacing the endpoint, binding the burst identity, and removing old gateway secrets
- bootstrap lock (`BOOTSTRAP_LOCKED`) and single-tenant Entra OIDC reader authentication

## Deploy to Azure

Live demo: <https://ai-gateway-governance-demo.salmonbush-57fddba4.swedencentral.azurecontainerapps.io>

Terraform in `infra/` deploys the application to a dedicated Azure Container Apps Express environment in Sweden Central (`rg-ai-gateway-governance-demo`). It creates a Basic ACR (`acraigwgovdemo`), delegated VNet subnet, app and burst user-assigned identities, role assignments, and a scale-to-zero Container App (`ai-gateway-governance-demo`) with one maximum replica. `gateway.tf` additionally owns `aigw-bits-swe-1124` in the existing `rg-ai`, its two model registrations/aliases, and gateway identity grants. The existing Foundry account (`demo-swe`) and its deployments remain external and are never recreated.

The deployed site keeps its existing single-tenant Entra reader login (`ALLOWED_USERS=tenant:*`).
Only the reader OIDC and session secrets remain in Container Apps; model access uses managed identities.

Confirm the subscription, both resource groups, tenant-wide reader access, gateway/hosting/inference costs,
and role-assignment authorization before applying. Restore this checkout's ignored Terraform state
before deployment; do not import the earlier shared gateway into the dedicated gateway resource.
Then run:

```sh
export AZURE_CONFIG_DIR="$HOME/.azure-365"
export AZD_CONFIG_DIR="$HOME/.azd-365"
export AZURE_SUBSCRIPTION_ID="<approved-subscription-id>"
export ENTRA_TENANT_ID="<approved-tenant-id>"

cd ai-gateway-governance
./scripts/deploy.sh
```

The script verifies the existing Foundry deployment, reconciles the dedicated gateway and hosting
foundation, builds an immutable image in ACR, and updates the app while preserving reader authentication.
Existing-app updates reconcile the assigned gateway endpoint and burst identity as well as the image,
remove obsolete gateway-key settings/secrets, and stop/start the Express app so changes take effect.
It verifies `environmentMode: Express`, both identity bindings, scale `0..1`, `/healthz`, and the
unauthenticated Entra login redirect. These checks do not replace a real allowed/denied reader login
or live model/policy checks.

