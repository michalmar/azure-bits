# AI Gateway governance Azure infrastructure

Terraform creates a dedicated Sweden Central Container Apps Express environment,
delegated VNet subnet, Basic ACR, app and burst user-assigned managed identities,
role assignments, and a scale-to-zero Container App. `gateway.tf` owns the dedicated
`aigw-bits-swe-1124` AI Gateway in existing resource group `rg-ai`, the Foundry provider,
two model registrations, two aliases, and identity grants. The existing `demo-swe`
Foundry account and deployments remain external and are not recreated.

The app starts locked. `../scripts/deploy.sh` discovers the generated HTTPS
origin, creates or reuses a single-tenant Entra application, stores reader OAuth
and session secrets in Container Apps, and enables tenant-wide authenticated access.
Both gateway callers use managed identities and the **AI Gateway Models User** role.
The gateway uses its system-assigned identity and **Cognitive Services OpenAI User**
on Foundry. Normal and burst requests have independent identity-based counters.

The endpoint comes from `gateway_endpoint`, not a constructed hostname. The live
provider contract uses `foundry.endpoint.url` and top-level
`authentication.managedIdentity`; the older string-endpoint sample is rejected.
Gateway API versions are explicit because root and workspace contracts differ.

For existing apps the script targets foundation/gateway resources, then uses the
ETag-guarded updater to reconcile the image, gateway endpoint, burst identity,
and removal of legacy key secrets without overwriting reader authentication.
Do not apply a default full plan: the initial empty `container_image` means no
Container App, and reader secrets are managed by the updater rather than Terraform.

State is local in `infra/terraform.tfstate` and excluded from Git. Restore or
import that state before changing resources if it is lost.
