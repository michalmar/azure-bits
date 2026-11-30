# Azure Bits

Small, focused demos of Azure services and Microsoft Foundry capabilities. Each
demo is self-contained in a top-level folder with its code and setup
instructions, plus any frontend, tests, or infrastructure it needs.

**Browse the interactive catalog:** [GitHub Pages demo directory](https://michalmar.github.io/azure-bits/) (or serve the repository root locally with `python3 -m http.server 8000` and open [`index.html`](index.html)).

## Demo directory

| Demo | Description | Frontend | Run and deploy |
| --- | --- | --- | --- |
| [Foundry autonomous coworker](foundry-autonomous-coworker/) | A release status prompts an agent to flag missing sign-off as itself; the decision stays with the release manager. | Microsoft Teams group chat (Frontier preview; not deployed) | [Offline rehearsal and tenant checklist](foundry-autonomous-coworker/README.md) · [Terraform](foundry-autonomous-coworker/infra/) |
| [Foundry IQ knowledge graphs](foundry-iq-knowledge-graphs/) | Trace a fictional supplier outage across documents with an entity graph, then inspect agentic retrieval evidence and Microsoft-Retriever-1 planning activity. | [Live demo (Entra allowlist)](https://foundry-iq-knowledge-graphs-demo.mangoplant-89bf92cc.swedencentral.azurecontainerapps.io/) | [Offline preview](foundry-iq-knowledge-graphs/README.md#run-locally) · [Terraform setup](foundry-iq-knowledge-graphs/infra/) |
| [Foundry decision models](foundry-decision-models/) | Runs Microsoft-Decision-1.1 and GPT-6 Luna in parallel, one ticket at a time per model. Compare answers as they arrive, ground truth, and response times. | [Live demo (Entra allowlist)](https://foundry-decision-models-demo.salmonpebble-f9021b7a.swedencentral.azurecontainerapps.io) | [Offline preview and Foundry setup](foundry-decision-models/README.md) |
| [Foundry Copilot harness](foundry-copilot-harness/) | One-click workshop planner over fictional CSV offers: a versioned skill, Python calculation in the managed sandbox, web search and verified downloadable reports. Uses the existing Foundry project; all authenticated users of the configured Entra tenant can access it. | [Live demo](https://foundry-copilot-harness-demo.mangoplant-89bf92cc.swedencentral.azurecontainerapps.io) · [Frontend source](foundry-copilot-harness/static/) | [Local preview and deployment guide](foundry-copilot-harness/README.md) |
| [AI Gateway governance](ai-gateway-governance/) | Meeting-notes summarizer that compares a direct model call with Azure API Management AI Gateway. The gateway denies the large model (rate or token limit) and the app falls back to the small one. Managed identities authenticate both paths; a per-identity rate limit rejects bursts with a consistent error. Every decision is recorded in an audit trail. | [Live demo](https://ai-gateway-governance-demo.salmonbush-57fddba4.swedencentral.azurecontainerapps.io) · [Frontend source](ai-gateway-governance/static/) | [Run locally](ai-gateway-governance/README.md#run-locally) · [Deploy to Azure](ai-gateway-governance/README.md#deploy-to-azure) |
| [AI model release timeline](ai-model-release-timeline/) | Animated, source-linked comparison of OpenAI and Anthropic model releases from October 2024 through September 2026, with interactive playback and a deterministic 1080p video export. | [Interactive timeline](ai-model-release-timeline/static/) · [MP4](ai-model-release-timeline/media/model-release-timeline.mp4) | [Local setup and media export](ai-model-release-timeline/README.md) |
| [Foundry processing tier comparison](foundry-flex-processing/) | Sends the same prompt to GPT-5.6 Sol through Standard, Flex, and Priority processing in parallel, then compares response text, latency phases, token usage, actual processed tier, and retail-price-based cost. | [Live demo](https://foundry-flex-demo.mangoplant-8b221bda.swedencentral.azurecontainerapps.io) · [Frontend source](foundry-flex-processing/static/) | [Local setup, deployment, and measurement method](foundry-flex-processing/README.md) |
| [Foundry image models](foundry-image-models/) | Customer-ready gallery and playground for comparing four Foundry image models. Supports prompt-only generation and image editing when the selected model exposes image-input capability. | [Live demo](https://foundry-image-models-demo.calmrock-baf930f6.swedencentral.azurecontainerapps.io) · [Frontend source](foundry-image-models/static/) | [Local setup](foundry-image-models/README.md#local-setup) · [Deploy to Azure](foundry-image-models/README.md#deploy-to-azure) |
| [Foundry GPT-Live conversation](foundry-gpt-live/) | Full-duplex voice conversation with live transcripts, interruption support, and a selectable 1–15 minute session timer (five minutes by default). | [Live demo](https://foundry-gpt-live-demo.wonderfulforest-c2bd4c50.swedencentral.azurecontainerapps.io) · [Frontend source](foundry-gpt-live/static/) | [Run locally](foundry-gpt-live/README.md#run-locally) · [Deploy to Azure](foundry-gpt-live/README.md#deploy-to-azure) |
| [MAI audio studio](foundry-mai-audio/) | Source-linked MAI audio guide, cached listening comparisons, expressive Voice 2.1 / Flash playground, and real streaming captions with partial/final text. | [Live demo](https://foundry-mai-audio-demo.mangoplant-89bf92cc.swedencentral.azurecontainerapps.io) · [Frontend source](foundry-mai-audio/static/) | [Run locally](foundry-mai-audio/README.md#run-locally) · [Deploy to Azure](foundry-mai-audio/README.md#deploy-to-azure) |
| [Azure Speech Live Interpreter](foundry-speech-live-interpreter/) | Browser and CLI demo for real-time speech translation with automatic open-range input-language detection and live synthesized translated audio. Personal Voice is shown only when Limited Access approval is verified and enabled on the configured Speech resource. | [Live demo](https://foundry-speech-interpreter.calmmeadow-e5324689.swedencentral.azurecontainerapps.io) · [Frontend source](foundry-speech-live-interpreter/static/) | [Local setup](foundry-speech-live-interpreter/README.md#configure-and-run-locally) · [Infrastructure and deployment](foundry-speech-live-interpreter/README.md#infrastructure) |

## Common Azure setup

Azure CLI is expected to be signed in. Set both repository-specific
configuration directories for every Azure CLI, Azure Developer CLI, and
Terraform command:

```bash
export AZURE_CONFIG_DIR="$HOME/.azure-365"
export AZD_CONFIG_DIR="$HOME/.azd-365"
```

Demo workloads use managed identity when accessing Azure services. Do not
replace managed identity with API keys, storage keys, or client secrets.

Before provisioning or deployment, confirm the target subscription, resource
group, dependent Azure resources, expected costs, and authorization to create
resources or role assignments. Follow the linked demo README for the exact
prerequisites and commands.

## Shared Terraform provider cache

Each demo keeps its own Terraform configuration and state, but provider binaries
can share a local cache instead of occupying hundreds of megabytes per demo.
Create the cache once:

```bash
mkdir -p "$HOME/.terraform.d/plugin-cache"
```

Add this setting to `~/.terraformrc` (preserve any existing settings):

```hcl
plugin_cache_dir = "$HOME/.terraform.d/plugin-cache"
```

Subsequent `terraform init` commands reuse matching provider versions from this
cache and use symbolic links where supported. Existing local provider copies
are not migrated automatically. After removing only a demo's
`infra/.terraform/providers` directory, run `terraform init` in that demo's
`infra` directory before the next Terraform operation; initialization does not
deploy Azure resources. Keep `terraform.tfstate`, its backups,
`.terraform.lock.hcl`, and the rest of `.terraform` intact.

Run initializations sequentially when using the same cache: concurrent cache
writes are not guaranteed safe. Different provider versions remain separate,
and Terraform does not automatically remove old cached versions.

## Repository conventions

The project also includes an [Azure demo manager canvas](.github/extensions/azure-demo-manager/)
for the demo catalog, read-only Azure inventory, and asynchronous Terraform
plan/apply/destroy with explicit target approval. Terraform lifecycle operations
do not replace each demo's image, authentication, content-publishing or seeding steps.

- Start a demo with [`/create-demo`](.agents/skills/create-demo/SKILL.md), for
  example: `/create-demo Compare two deployed models on fictional support tickets; local preview first.`
- Keep each demo in its own clearly named top-level folder.
- Keep demo-specific code, configuration, documentation, tests, and Terraform
  inside that folder.
- Include a demo README covering purpose, prerequisites, configuration, local
  execution, validation, and deployment.
- Use the shared [Azure demo frontend skill](.agents/skills/azure-demo-frontend/SKILL.md)
  so browser demos retain consistent typography, colors, controls, navigation,
  spacing, and responsive behavior.
- Use Terraform for Azure infrastructure and Azure Container Apps for deployed
  web demos unless a demo documents an approved exception.
- Run the [demo radar skill](.agents/skills/demo-radar/SKILL.md) periodically
  (`/demo-radar`, optionally `dry run` or specific demo folders). It researches
  what changed for each demo and files `demo-radar` GitHub issues to fix,
  refresh, extend, or retire demos; close an issue as "not planned" to discard
  it, and later runs will not re-file it without new evidence.
