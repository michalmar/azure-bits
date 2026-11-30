# Azure deployment

The demo reuses a Sweden Central **Container Apps Express** environment,
its VNet and Blob private DNS zone, a registry with managed-identity pulls,
and existing Azure OpenAI model deployments. Terraform creates the demo's
resource group, app identity, app, dedicated Cool Blob account and private
endpoint, and a Dedicated Basic Foundry IQ service with Standard Knowledge
Retrieval. The default Search region is West US 3; only the fictional corpus
should be sent there. Provisioning pushes an edge list and document text
directly into Search. There is no managed Blob indexer: that private ingestion
configuration would require S2, S3, L1 or L2.

```mermaid
flowchart LR
  Reader -->|HTTPS / Entra allowlist| Web[ACA Express / Sweden Central]
  ACR[Existing ACR] -->|Managed identity image pull| Web
  Web -->|Private endpoint / managed identity| Site[Cool Blob / site]
  Web -->|HTTPS / managed identity| Search[Foundry IQ Basic / West US 3]
  Operator -->|Entra / upload fictional evidence and edges| Search
  Web -.->|Optional setup command / managed identity| Foundry[Existing GPT-6 Luna / Sweden Central]
```

Basic is charged while idle. Standard Knowledge Retrieval is separate from the
service tier and is required for Microsoft-Retriever-1. Private endpoints, storage, retrieval tokens and
ingestion inference also incur charges. Cool-tier blobs have retrieval and
minimum retention charges. ACA scales to zero, not the entire stack. Search
ingress uses the HTTPS service endpoint, with local authentication disabled;
Blob public networking, public access and keys are disabled from creation.

## Preflight

From `foundry-iq-knowledge-graphs/`, after confirming the subscription, Demo RG,
the exact shared resources, and authorization to provision Basic, roles and a
single-tenant Entra registration:

```bash
export AZURE_CONFIG_DIR="$HOME/.azure-365"
export AZD_CONFIG_DIR="$HOME/.azd-365"

az account show --query '{subscription:id,tenant:tenantId}' -o table
az ad signed-in-user show --query 'id!=null' -o tsv
az rest --method post \
  --url 'https://management.azure.com/providers/Microsoft.Search/fetchOfferings?api-version=2026-09-01-preview' \
  --query 'regions[?regionName==`westus3`].{features:features[].name,sku:skus[].sku.name}'
subscription="$(az account show --query id -o tsv)"
az rest --method get \
  --url "https://management.azure.com/subscriptions/$subscription/providers/Microsoft.Search/locations/westus3/usages?api-version=2026-11-01" \
  --query 'value[?name.value==`basic`].{used:currentValue,limit:limit}' -o table
```

Use the approved operator as the only reader. Microsoft Graph must accept the
interactive Azure CLI session before any billable resources are created; an
ARM inventory or existing administrator role does not prove Graph access.
If Graph returns `InteractionRequired`, sign in interactively with the Graph
scope and retry the read-only check:

```bash
tenant="$(az account show --query tenantId -o tsv)"
az login --tenant "$tenant" --scope https://graph.microsoft.com/.default
az ad signed-in-user show --query 'id!=null' -o tsv
```

Confirm Express mode via `Microsoft.App/managedEnvironments@2026-03-02-preview`.
Confirm a private endpoint subnet in the Express VNet and that the Blob DNS
zone is linked to that VNet. Check the registry is reachable from Express
and supports `AcrPull`. For optional model preparation, confirm GPT-6 Luna on the
approved Foundry account and use its `*.openai.azure.com` origin. These are
existing resources; do not import them into the demo state.

## Build and provision

Requires Terraform, Azure CLI, PowerShell 7.4+, `jq`, and the approved
Python package feed for the bundled publisher lock. Set a credential-free
`APPROVED_PIP_INDEX_URL`; do not pass feed credentials as build arguments.
Build from the staged context rather than the checkout:

```bash
work="$(mktemp -d)"
python scripts/stage.py "$work/image"
az acr build --registry "$REGISTRY" --image "foundry-iq-demo:$TAG" \
  --build-arg "PIP_INDEX_URL=$APPROVED_PIP_INDEX_URL" "$work/image"
az acr repository show --name "$REGISTRY" --image "foundry-iq-demo:$TAG" --query digest -o tsv
```

Supply these inputs in an untracked `infra/terraform.tfvars`, or use
`TF_VAR_` environment variables:

| Input | Value |
| --- | --- |
| `subscription_id`, `resource_group_name` | Approved subscription and demo group. |
| `shared_hosting_group`, `express_environment_name`, `registry_name` | Approved existing hosting foundation. |
| `private_endpoint_subnet_id`, `blob_private_dns_zone_id` | Approved subnet and zone in the hosting VNet. |
| `foundry_account_id` | Resource ID of the account with GPT-6 Luna for the optional preparation command. |
| `seed_operator_object_id` | The approved user object ID from `az ad signed-in-user show --query id -o tsv`. |
| `container_image` | `registry.azurecr.io/foundry-iq-demo@sha256:…`, using the actual approved digest. |
| `approve_dedicated_basic` | `true` only with explicit Basic approval. |
| `search_region` | `westus3` by default; confirm SKU and Retriever availability for any override. |

```bash
terraform -chdir=infra init
terraform -chdir=infra plan -out="$work/demo.tfplan"
# Review the plan before applying, including changes in the shared foundation.
terraform -chdir=infra apply "$work/demo.tfplan"

terraform -chdir=infra output -json publisher_settings > "$work/site.json"
origin="$(terraform -chdir=infra output -raw origin)"
```

Keep the publisher settings file until upload and lockdown are verified; it
contains the recovery marker. Verify the web Blob private endpoint is
`Approved`. Get the actual origin's `/healthz` and confirm no demo content is
available before configuring its reader.

## Configure the reader and publish

Create a dedicated `AzureADMyOrg` app registration with the actual redirect
URI. The hosting helper creates one OAuth client credential for reader
sign-in, stores it only in ACA, and allowlists the signed-in operator by
tenant and object ID. The OAuth credential is not used for Search, Blob, or
model access.

```bash
client_id="$(az ad app create --display-name 'Foundry IQ graph demo reader' \
  --sign-in-audience AzureADMyOrg --web-redirect-uris "$origin/oauth/entra/callback" \
  --query appId -o tsv)"
az ad sp create --id "$client_id" --query 'appId!=null' -o tsv
pwsh -File scripts/configure-host.ps1 -Action reader \
  -SiteSettings "$work/site.json" -ClientId "$client_id"

python scripts/stage.py --site "$work/site"
pwsh -File scripts/configure-host.ps1 -Action publish -SiteSettings "$work/site.json" \
  -SiteDirectory "$work/site"
```

The authenticated, temporary ACA relay publishes web assets only. If an
operation is interrupted, inspect the marker and run `Publish-Content.ps1 -Action
Lockdown -SettingsPath <affected settings file>` from the
[publisher skill](../../.agents/skills/aca-web-publish/) before proceeding.
Do not run concurrent publishers. Never enable public Blob access as a
recovery measure.

For an update to an existing deployment, reuse its publisher settings and
leave the Entra registration and Search indexes unchanged. Build the new
image, use `-Action enable-live -GraphIndex <current-index> -Image
<new-image-digest>` to update the backend, then stage and publish the site.
The relay uploads the versioned assets before `index.html`, so old HTML
continues to reference its previous files until refresh.

## Index, verify, and enable live runs

Use the local Python environment from the demo README. The administrative
seeding command uses Azure CLI authentication, unlike the web workload.

For optional GPT-6 Luna preparation, run
`cd /app && python -m app.extract --endpoint "$APPROVED_AZURE_OPENAI_ENDPOINT"` inside the
running app's console. This passes only the fictional document text and the
ontology to the existing model under the app's managed identity. Save the
single JSON output locally and pass `--model-edges <file>` to `app.seed`.
If the model command cannot run, explicitly omit `--model-edges` to seed
the checked-in, reviewed assertions instead. The live graph and retriever
are the same in both cases.

```bash
graph_index="$(python -m app.seed \
  --search-endpoint "$(terraform -chdir=infra output -raw search_endpoint)")"
pwsh -File scripts/configure-host.ps1 -Action enable-live \
  -SiteSettings "$work/site.json" -GraphIndex "$graph_index"
```

The seeding command checks both expected GQL paths with hydrated evidence
and requires a successful Microsoft-Retriever-1 planning record with
evidence before printing the graph index. No automatic fallback occurs.

Complete sign-in as the allowlisted user and run **Run live in Azure**. Verify
the same two cited paths and a real `modelQueryPlanning` record showing
`microsoft-retriever-1`. Check disallowed access with a tenant account not
on the list, confirm assets load only after authentication, and confirm the
upload routes are `404` and temporary Contributor assignments are absent.
Confirm the stored blobs are Cool, and review the final Express ingress,
private links, RBAC and min-0/max-1 configuration. An ARM success or health
response alone is not a successful demo.
