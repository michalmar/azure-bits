# Terraform: Release Check

## Scope and reuse

The default target is the existing Foundry project
`https://demo-swe.services.ai.azure.com/api/projects/demo-swe-prj`
in `rg-ai` (Sweden Central), with ACR `7bc68c6demosweprjbb7eacr` in the same
resource group. The project already has a system-assigned managed identity,
an Application Insights connection, and **Container Registry Repository
Reader** on this ABAC-enabled ACR. No ACR connection was listed at the account
or project scope. The registry admin account is disabled.

Terraform reads the project and registry and manages only an identity-based
project-to-ACR connection and the named Foundry data-plane hosted agent. If
another stack has since provided the registry connection, use
`manage_registry_connection = false` **before the first apply**. It does not
create a resource group, ACR, Azure Container Apps environment, Bot Service,
model deployment, monitoring resource, or role assignment. Its Python
container has no inference client; the agent account and membership are
provisioned separately when a manager hires the approved blueprint in Teams.

Public network access is enabled on the existing Foundry account and ACR;
the demo does not change those settings. An actual image pull remains to
be verified. For another project/ACR, independently verify network
reachability, the project's ACR pull permissions, a working monitoring
connection, and the intended deployment region before applying.

## Prepare the release

Do not run the image push, apply or Microsoft 365 publication until the Azure
subscription and resource group, permissions, costs, and tenant approval are
confirmed. Use a scoped **Foundry Project Manager** for deployment,
write access to create the project connection, and **Container Registry
Repository Writer** for the image repository in this ABAC-enabled registry.
See the [Foundry permission matrix](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agent-permissions).

Install Docker (running, with `linux/amd64` support), Azure CLI and Terraform
1.4+. Run from `foundry-autonomous-coworker/`:

```bash
set -e
export AZURE_CONFIG_DIR="$HOME/.azure-365"
export AZD_CONFIG_DIR="$HOME/.azd-365"
export TF_VAR_subscription_id='<confirmed-subscription-id>'
export TF_VAR_teams_chat_id='<decoded-demo-chat-id>'
REGISTRY=7bc68c6demosweprjbb7eacr
IMAGE=azure-bits-release-check
RELEASE_TAG='<unique-release-tag>'

LOGIN_SERVER=$(az acr show --name "$REGISTRY" --subscription "$TF_VAR_subscription_id" --query loginServer -o tsv)
az acr login --name "$REGISTRY" --subscription "$TF_VAR_subscription_id"
docker build --platform linux/amd64 -t "$LOGIN_SERVER/$IMAGE:$RELEASE_TAG" .
docker push "$LOGIN_SERVER/$IMAGE:$RELEASE_TAG"
DIGEST=$(az acr repository show --name "$REGISTRY" --image "$IMAGE:$RELEASE_TAG" \
  --subscription "$TF_VAR_subscription_id" --query digest -o tsv)
export TF_VAR_image_uri="$LOGIN_SERVER/$IMAGE@$DIGEST"

terraform -chdir=infra init
terraform -chdir=infra plan -out=release.tfplan
```

Review the plan: for the checked project the expected initial result is
**two additions, no changes or deletions**. Keep the saved plan and state
private because they include the Teams chat ID. Use a secured remote state
for team deployments. Do not commit the saved plan. After separate approval
only, run `terraform -chdir=infra apply release.tfplan`.

Read `terraform -chdir=infra output -raw hosted_agent_version` and verify
that version is **active** in Foundry. Check that the selected version receives
endpoint traffic before [requesting publication](../README.md#configure-and-deploy-in-teams).
Do not run `azd provision` from a reference sample against this shared project.
If the hosted version cannot pull the image, confirm the project connection
and exact registry/repository Reader scope with the platform owner instead
of enabling registry passwords. If the tenant lacks Frontier, don't publish
the same container as an ordinary Teams bot and call it a hired Autopilot.

For teardown, retire the hired instance and blueprint with the Microsoft 365
admin first; Azure deletion does not offboard the agent user account.
`prevent_destroy` protects the hosted agent against accidental Terraform
deletion. After confirming no instances or other consumers remain, review an
explicit removal plan for the demo agent and any demo-owned connection. Do
not delete the existing project or registry.
