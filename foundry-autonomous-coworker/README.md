# Foundry autonomous coworker: Release Check

**Status:** runnable offline rehearsal and Terraform for a future Teams demo.
The [Foundry Autopilot](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/autopilot-overview)
has not been deployed or hired in Teams.

## What the audience sees

A QA teammate posts a release status in a Teams group chat, without
`@mention`ing the agent. **Release Check** flags the missing Security sign-off
under its own name. The manager, not the agent, decides whether the release
can go ahead.

1. In a dedicated demo group chat, post `Release signal: QA=done; Security=pending`.
   Expect `Release hold: still pending: Security sign-off. The release manager decides whether to proceed.`
2. Show the message sender and the instance's named manager in its organizational
   profile or in the Agent 365 registry. The agent's sender identity is not the
   identity of the teammate who posted the status.
3. Optionally post `Release signal: QA=done; Security=done`. The agent reports
   that both checks are complete but does not approve or deploy the release.
   Ordinary chat gets no response; an incomplete signal cannot clear the hold.

**BDM takeaway:** the team sees a blocker before release and still knows who can
make the decision. **TDM takeaway:** a Foundry hosted blueprint is approved
once; every hired instance has its own Entra agent user account, permissions
and manager. The implementation responds in one allowlisted group chat only.

**Krátký komentář pro prezentujícího:** „QA právě oznámilo, že testy prošly.
Nikdo agentovi nezadal úkol. Sám upozornil, že chybí bezpečnostní schválení.
Pod zprávou je podepsaný agent, ale o vydání pořád rozhoduje člověk.“

The demo reacts to a message event. It does not show a timer, unattended
delivery while everyone is signed out, arbitrary language understanding, or
access to a release system. The checks are deliberately deterministic: only
the current synthetic signal is evaluated; there is no model call, chat
history, Graph client, or external write.

## Run locally

From the repository root, with Python 3.10+ and no Azure or Teams credentials:

```bash
cd foundry-autonomous-coworker
python3 release_check.py
python3 release_check.py 'Release signal: QA=done; Security=done'
python3 release_check.py 'Release signal: QA=done'
python3 release_check.py 'Thanks for the update'
python3 -m unittest discover -s tests -v
```

The CLI labels every result **offline sample** and runs the same decision
function as the Teams handler using a synthetic conversation ID. Present it
as a rehearsal if Teams access is unavailable, not as evidence of a Teams
sender or successful licensing.

## Licensing and tenant preflight

Use the [Foundry Autopilot quickstart](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/agent-365#licensing-and-enrollment),
not the licensing rules for an ordinary published Teams bot.

| Check | What to verify before booking the demo |
| --- | --- |
| Frontier enrollment | A **Global Administrator** enables [Agent 365 Frontier](https://learn.microsoft.com/en-us/microsoft-agent-365/frontier) and accepts the terms. The Foundry guide lists at least one tenant license of Microsoft 365 Copilot or Agent 365 (including Microsoft 365 E7). The Frontier page's enrollment section says E7, but its FAQ also lists Copilot. Verify eligibility in **Microsoft 365 admin center > Agents > Overview** rather than treating a given SKU as a guarantee. |
| Agent instance | In **Billing > Licenses**, verify the preview pack is present and has one seat free. Eligible tenants get a 25-seat preview pack; each hired instance consumes one seat, not one seat per attendee. The GA Agent 365 per-user model is separate; [Microsoft lists US prices](https://www.microsoft.com/licensing/faqs/122) of $15/user/month standalone and $99/user/month for E7. Neither price confirms preview access. |
| Teams and consent | The manager and teammate need working Teams access in the target tenant. Use only a dedicated group chat with consenting demo participants. Tenant/app policy must allow the instance in group chats and delivery without an `@mention`; verify chat-scoped [RSC `ChatMessage.Read.Chat`](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/enable-receive-all-chat-messages) where applicable and approve it upon installation. Do not grant tenant-wide chat read or channel read for this scenario. |
| Agent resources and geography | The separate [Microsoft 365 Resources for Agents service description](https://learn.microsoft.com/en-us/office365/servicedescriptions/office-365-platform-service-description/microsoft-365-resources-for-agents) lists its Autopilot preview as initially limited to eligible US customers, with Microsoft 365 Copilot for the accountable user, enabled consumption billing and a recurring 100 Copilot Credits per agent/month plus usage. It does not establish that the Foundry quickstart has the same rollout. For a non-US/EEA tenant, have the admin verify whether those terms apply, the actual offer, costs and Teams hire eligibility; an Azure region or Frontier seat alone does not establish these. Do not enable billing just to check. |
| Approval | A **Global Administrator** or **AI Administrator** approves the blueprint and limits who can hire it to the demo group or the presenter. Use synthetic data only. |

Azure hosted-session compute and registry storage are separate from Microsoft
365 licensing. This implementation uses no model inference or paid tools.
Microsoft 365 license inventory, tenant policies and Teams delivery have not
been checked in the target tenant.

## Configure and deploy in Teams

The [Terraform instructions](infra/README.md#prepare-the-release) reuse Azure resources
and do not publish or hire anything. Obtain separate approval for deployment,
tenant publication, any charges and the chat access before doing the following:

1. Create a test group chat with two demo users in Teams (not a private
   channel). Copy a message link from that chat and URL-decode the chat
   segment after `/l/message/` to obtain the `19:…@thread.v2` conversation ID.
   Keep that ID in private Terraform inputs. Do not use a message ID.
2. Use Terraform to deploy the hosted agent; wait for its version to become
   active and select it for endpoint traffic. Publish it as an **Autopilot
   blueprint**, following the [Autopilot publishing API](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/agent-365#the-publish-api).
   Start with [`publish.example.json`](publish.example.json) and substitute
   the **agent identity blueprint client ID** (not an agent user object ID),
   publisher details, and approved privacy/terms URLs in `publish.local.json`.
   Obtain the blueprint client ID from the agent's identity metadata or from
   the Entra admin.
   `canRespondWithoutMention` requests the behavior; it does not override
   Teams policy or consent. On the existing public-network-enabled project,
   [publishing can configure the channel endpoint](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/publish-copilot-virtual-network#step-2-enable-source-ip-filtered-activity-protocol-access-and-bot-service-authorization)
   without a custom web endpoint or a network policy change.

   From this demo folder, after authorization:

   ```bash
   export AZURE_CONFIG_DIR="$HOME/.azure-365"
   export AZD_CONFIG_DIR="$HOME/.azd-365"
   PROJECT_ENDPOINT="$(terraform -chdir=infra output -raw project_endpoint)"
   AGENT_NAME=azure-bits-release-check  # Match agent_name if you overrode it.
   az rest --method post --resource https://ai.azure.com \
     --url "$PROJECT_ENDPOINT/agents/$AGENT_NAME/microsoft365/publish?api-version=2025-11-15-preview" \
     --headers Content-Type=application/json --body @publish.local.json
   ```

3. In **Microsoft 365 admin center > Agents > All agents > Requests**, approve
   only the required audience, permissions, and hiring scope. After the
   registry shows **Available**, open **Teams > Apps > Agents for your team**,
   select the blueprint, **Create instance**, and name it `Release Check`.
   Verify the named manager, add the instance to the demo group chat, and
   verify that Teams grants the required consent for unmentioned messages.
4. Run the exact scenario above as the QA teammate. Confirm the reply really
   appears as `Release Check` and ordinary chat in that group gets no reply.
   If the app can't be added to the group, or the message gets no reply
   without an `@mention`, the live requirement isn't met. Check group install
   scope, RSC, visible instance, active agent version and the configured ID;
   use the labeled offline rehearsal instead of simulating a live result.

```mermaid
flowchart LR
    qa[QA teammate] -->|Release signal| teams[One Teams group chat]
    teams -->|Activity event| hosted[Foundry hosted agent]
    acr[Existing Azure Container Registry] -->|Project managed identity pulls image| hosted
    hosted -->|Reply as hired instance| teams
    admin[M365 admin] -->|Approves hiring scope| blueprint[Autopilot blueprint]
    blueprint -->|Hired in Teams| instance[Entra agent user account]
    manager[Named manager] -->|Oversees| instance
    instance -->|Sender identity| hosted
```

## Evidence

Public product documentation, announcements, and implementation references
were reviewed on **2026-11-25**. The scoped Azure check inspected only existing
deployment dependencies; it did not read Teams chats or other workplace
content. Coverage and limits:

| Source class / source | Date or revision | Retrieval and use |
| --- | --- | --- |
| Microsoft launch: [Ignite roundup](https://devblogs.microsoft.com/foundry/whats-new-in-microsoft-foundry-ignite-2026/#autonomous-agents-as-accountable-coworkers-(preview)), [product announcement](https://devblogs.microsoft.com/foundry/build-trusted-autonomous-agents-for-your-team-with-microsoft-foundry/), [digital coworker walkthrough](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/from-agents-to-digital-coworkers-with-foundry-autonomous-agents/4572590) | 2026-11-24, 11-19, 11-18 | `web_fetch`, 3 pages; feature status and scope, not tenant availability. |
| Microsoft Learn: [Foundry Autopilot quickstart](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/agent-365), [Autopilot overview](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/autopilot-overview), [Frontier](https://learn.microsoft.com/en-us/microsoft-agent-365/frontier), [Teams group chats](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-and-group-conversations), [RSC](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/enable-receive-all-chat-messages) | 2026-08 to 11 | `web_search` and `web_fetch`, 5 pages used for publish, hire, consent and license steps. |
| Microsoft licensing: [Agent 365 FAQ](https://www.microsoft.com/licensing/faqs/122), [Microsoft 365 Resources for Agents](https://learn.microsoft.com/en-us/office365/servicedescriptions/office-365-platform-service-description/microsoft-365-resources-for-agents) | FAQ undated; service description 2026-11-17 | `web_search` and `web_fetch`, 2 pages used; GA pricing and separate preview billing/eligibility. |
| Microsoft Learn: [Hosted agents](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agents), [Terraform](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/deploy-hosted-agent-terraform), [Hosted deployment](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/deploy-hosted-agent), [permissions](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agent-permissions), [native Activity](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/native-activity-adapter), [adapter setup](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/add-protocol-adapter), [SDK reference](https://learn.microsoft.com/en-us/python/api/overview/azure/ai-agentserver-activity-readme), [publishing](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/publish-copilot-virtual-network), [connection schema](https://learn.microsoft.com/en-us/azure/templates/microsoft.cognitiveservices/2025-12-01/accounts/projects/connections) | 2025-12-01 ARM API; documentation updated 2026-10 to 11 | `web_search` and `web_fetch`, 9 pages used; ARM, native Activity, permissions and regional hosting. |
| Public source: [SDK echo example](https://github.com/Azure/azure-sdk-for-python/tree/azure-ai-agentserver-activity_1.0.0/sdk/agentserver/azure-ai-agentserver-activity/samples/01-echo), [Microsoft registry connection template](https://github.com/microsoft/Foundry-Agent-Solution-Templates/tree/main/private-network-hosted-agent/infra-terraform/modules/container-registry-connection), [PyPI package metadata](https://pypi.org/pypi/azure-ai-agentserver-activity/1.0.0/json) | SDK 1.0.0; template `main` | `web_fetch` and `curl`, 4 source files/metadata responses used. The PyPI HTML view failed, but the JSON metadata returned the pinned release. |
| Linked Foundry samples: [Python legacy sample](https://github.com/microsoft-foundry/foundry-samples/tree/main/samples/python/foundry-autopilot-agent), [pinned walkthrough snapshot](https://github.com/microsoft-foundry/foundry-samples/tree/f960ccb05b003fa274e9b5903f9d39ac1228eb65/samples/python/autopilot-agents) | `main` and `f960ccb…` | `web_fetch`/`gh api`, 0 files retrieved (404). Template tree discovery via authenticated GitHub API also hit 403 SAML; its public raw Terraform was retrievable. Search-only leads were not treated as verified implementations. |
| Target Azure project | 2026-11-25 | Azure CLI, 1 Foundry project and 1 reusable ACR verified. The project already has an App Insights connection and registry Reader role but no ACR connection was listed. Three existing model deployments and a Priority alias were observed, none needed here. Terraform plan with placeholders showed 2 adds, 0 changes and 0 destroys; no apply, build/push, publication or hire was performed. |
