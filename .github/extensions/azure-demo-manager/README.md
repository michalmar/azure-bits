# Azure demo manager canvas

Project-scoped Copilot extension for this repository's demo catalog and
**asynchronous Terraform infrastructure lifecycle**. No npm dependencies.
Opening the canvas never provisions, deploys or deletes Azure resources.

## Use

Requires Node.js 22+, Terraform, the Azure CLI already signed in under
`~/.azure-365`, and the original local `infra/terraform.tfstate` for each
existing deployment. Reload extensions, then ask Copilot to open
`azure-demo-manager`. The canvas is shared with the project; deployment inputs,
plans, logs and history remain private to the local checkout's user.

1. **Ověřit Azure** starts a read-only background resource inventory. An ACA
   resource's existence is not an application health or authentication check.
   The initial catalog explicitly distinguishes local TF state from verified
   Azure inventory. Demos without Terraform remain visible without lifecycle
   buttons.
2. **Postavit / upravit** or **Zrušit** opens the explicit subscription/RG
   target and input form. Select a non-auto-loaded tfvars file if needed, or
   enter non-secret Terraform variables as JSON. Terraform still loads
   `terraform.tfvars` and `*.auto.tfvars` normally. Explicit JSON overrides the
   selected file; subscription/RG inputs override both where those variables
   exist. Missing required inputs fail visibly; the extension does not guess
   deployed inputs or source `.env`.
3. Planning runs `init` (without upgrade or backend migration), then `plan`
   with `-input=false`, `-lock-timeout=60s` and a private saved plan. This
   does not apply resource changes.
4. Review the resource/action/scope summary **and the full Terraform text in
   the local log whose path is displayed**, then confirm authorization and
   type the exact operation, demo, subscription and RG. Only that saved plan
   is applied. Plans expire after 30 minutes and changes to infrastructure
   inputs or local state invalidate them.

**Terraform apply is not an end-to-end app publisher.** Some demo deployment
scripts also build an image, configure reader authentication, publish private
Blob content, seed Search or deploy agents. This canvas deliberately does not
replay those scripts. Follow the individual demo README for those steps.
Destroy can irreversibly remove ACR images, data and authentication settings;
do not destroy a demo you expect to restore without first securing the
required artifacts, inputs and runtime configuration.

For existing deployments, supply the deployed image digest and full inputs.
Several demos create their ACA only when `container_image`/`image` is set;
empty defaults can otherwise remove the app. Deploy plans containing any
resource deletion/replacement are therefore rejected. Destroy remains a
separate, explicitly approved plan.

## Safeguards and limits

- Azure CLI and Terraform subprocesses always receive
  `AZURE_CONFIG_DIR=$HOME/.azure-365` and `AZD_CONFIG_DIR=$HOME/.azd-365`.
  The subscription is passed explicitly without changing the shared CLI
  default. Terraform uses Azure CLI administrative authentication, not
  workload keys; existing managed-identity workload configurations are kept.
- Fixed executable/argument arrays; no shell command input, arbitrary working
  directory, `-target`, `-auto-approve`, workspace or backend input.
  Inherited `TF_CLI_ARGS*`, `TF_VAR_*`, `ARM_*` and custom TF data/config
  locations are removed; use the explicit input form for variables.
- Only the default workspace with local state is supported. Remote backends
  are rejected instead of treating absent local state as absent deployment.
  An existing RG without owned state requires manual recovery/import.
- The target must match local state. Unknown resource scopes and changes
  outside the target RG are rejected. Role assignments in the same
  subscription may refer to a shared resource group; their scopes appear in
  the plan summary and require authorization.
- Known active cross-demo dependencies are detected from local state
  references. For example, MAI audio's hosting foundation must not be
  destroyed while Copilot harness or IQ knowledge graphs still references
  it. This is not a complete Azure dependency graph: missing states and
  external consumers still require operator review.
- One job at a time per checkout, including read-only refresh. Terraform
  retains its own state lock. Do not run external Terraform against the same
  stacks concurrently or manage the same local state through another clone.
- Jobs run in detached local Node workers, independent of canvas/provider
  lifetime. The machine must remain awake. No automatic retries or resumption
  of mutating work. An interrupted worker is reported; inspect Terraform
  state and the log before explicitly retrying. Closing a panel does not
  cancel a job. There is intentionally no force-unlock or kill button.
- Loopback-only server; unguessable per-panel URL, exact Host/Origin checks on
  writes, JSON-only mutation endpoints, no CORS, no remote assets. Agent
  actions expose only status and read-only refresh; apply approval is in the
  UI.

## Local data

Durable storage is keyed by the absolute checkout path, **not** by panel ID:

```text
$COPILOT_HOME/extensions/azure-demo-manager/artifacts/<checkout-hash>/
  profiles.json
  cloud.json
  jobs/<job-id>/
    job.json
    input.json
    inputs.tfvars.json
    plan.tfplan
    terraform.log
```

`COPILOT_HOME` defaults to `~/.copilot`. Directories are private and generated
files use mode `0600`. Plans and raw logs may contain sensitive Terraform
values: keep this directory private and never commit or share it. The HTTP
API returns only resource/action/scope summaries, not raw state, plan JSON
or logs. History is retained on disk; the UI shows the latest 40 jobs.
Multiple panels share the same jobs and profiles. A reload reopens the panel
without replaying mutations.

## Development

```bash
node --test .github/extensions/azure-demo-manager/manager.test.mjs
```

The tests launch real background workers against fixture `az`/`terraform`
executables; they do not use or change Azure resources. They cover persistent
async planning/apply, explicit approval, stale/expired plans, dependency and
target guards, private diagnostics, environment isolation and Azure inventory.
