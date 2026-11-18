# Deploy the live comparison to Azure

This provisions a dedicated Sweden Central Container Apps Express environment
and application, registry, managed identity, and private Cool Blob Storage.
It reuses the two Foundry deployments; it does not deploy new models. The
application starts locked (only `/healthz` is available) and requires
single-tenant Entra sign-in before the frontend is published. Only the
allowlisted Entra object ID can use the live API.

Confirm the subscription, `rg-foundry-decision-models-demo` resource group,
Foundry account, and authorization to create Azure resources, role assignments,
and an Entra app registration. You'll need Terraform, Azure CLI, Python 3,
PowerShell 7.4+, and the approved Python package index. The registry, private
endpoint, DNS, storage and retrieval may incur charges when the app is idle.
Cool storage has retrieval and early-deletion charges.

## Provision and build

From `foundry-decision-models/`:

```bash
export AZURE_CONFIG_DIR="$HOME/.azure-365"
export AZD_CONFIG_DIR="$HOME/.azd-365"
export TF_VAR_subscription_id="<confirmed subscription UUID>"
export TF_VAR_foundry_account_name="demo-swe"
export TF_VAR_foundry_account_id="$(az cognitiveservices account show \
  --subscription "$TF_VAR_subscription_id" -g rg-ai -n "$TF_VAR_foundry_account_name" --query id -o tsv)"

terraform -chdir=infra init
terraform -chdir=infra apply

export TF_VAR_image="$(python3 hosting/build.py build \
  --registry "$(terraform -chdir=infra output -raw registry)" \
  --server "$(terraform -chdir=infra output -raw registry_server)" \
  --package-feed https://packagefeedproxy.microsoft.io/pypi/simple)"

terraform -chdir=infra apply
terraform -chdir=infra output -json publish_settings > infra/publish-settings.local.json
terraform -chdir=infra output -raw origin
```

The first apply is for new deployments only. Keep the Terraform state and
provide `TF_VAR_image` on future plans; Terraform protects the app from
accidental removal. The code-only image uses the repository ACA reader runtime
and its dependency lock. Frontend assets are uploaded separately and never
enter the image. Runtime image updates and secrets are managed on the app,
outside Terraform's declared bootstrap body. Do not copy credentials into state
or runtime metadata files.

For an existing deployment, build a new digest with `hosting/build.py build`,
then run `pwsh -NoProfile -File hosting/Update-Image.ps1 -SettingsPath
infra/publish-settings.local.json -Image "$TF_VAR_image"` before publishing the
matching frontend. This preserves the existing sign-in settings and uses the
Express stop/start workflow.

## Configure Entra and publish the site

Create a dedicated, single-tenant Entra app registration with a Web redirect
URI of `<actual-origin>/oauth/entra/callback` using the output above.
Configure its client ID, its tenant ID, and the Entra object ID of the intended
reader. The command creates a dedicated OAuth reader credential if none is
provided. That credential is not used to access Foundry or storage.

```bash
pwsh -NoProfile -File hosting/Configure-Entra.ps1 \
  -SettingsPath infra/publish-settings.local.json \
  -ClientId "<application client ID>" -TenantId "<tenant ID>" \
  -ReaderObjectId "<allowed Entra user object ID>"

SITE="$(mktemp -d)/site"
python3 hosting/build.py stage "$SITE"
pwsh -NoProfile -File ../.agents/skills/aca-web-publish/assets/scripts/Publish-Content.ps1 \
  -SettingsPath infra/publish-settings.local.json -Action Upload -Source "$SITE"
```

The publisher shuts off the relay and revokes temporary Blob write permission
after uploading. If interrupted, rerun it with `-Action Lockdown`. Preserve the
local publishing settings until lockdown is verified. Public Blob access,
storage keys, and API-key inference must remain disabled.

Check `/healthz`, verify anonymous `/api/config` and `/api/run` are denied,
then sign in from the allowlisted account. **Run all 10 tickets** should show
results as they arrive, with per-model totals and ground truth. Changing the
single-ticket threshold should not make another network request.
