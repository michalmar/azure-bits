# Demo radar research brief

Fill the `{placeholders}` and send everything below the line as one subagent
prompt. The subagent cannot ask questions; the scope decisions are fixed here.

---

You are researching one demo in the `azure-bits` repository
(`{repo_path}`) for a demo-radar run on {today}. The goal is to find what
changed in the world that should change this demo, with evidence strong enough
for the owner to act on.

Read and follow `{repo_path}/.agents/skills/web-research/SKILL.md`. Its
source-scope questions are already answered: **public sources only**, no
internal workplace material, and community posts count only as discovery leads,
never as evidence. Prefer Microsoft Learn, official Microsoft, MAI, and model
provider announcements, GitHub release notes, and package metadata.

Model memory is stale about what is current. Treat the catalog data below and
dated sources as the only truth about what is latest, available, or retired.

You may read the demo folder for context. Do not modify files, deploy, or
change Azure resources.

## Inputs

- **Demo:** `{folder}`: {purpose}
- **Showcased capability:** {capability}
- **Window:** {window_start} to {today}
- **Fingerprint:** {fingerprint}
- **State checks** (deployed models and versions, catalog lifecycle and
  successors, live URL status, package and provider lag, dated claims):
  {state_checks}
- **Platform sweep items tagged to this demo** (already retrieved; use them
  before searching again): {sweep_items}
- **Existing radar issues** (key, state, title, evidence URLs already cited):
  {existing_issues}. For an open issue, report only evidence not yet cited. For
  one closed as not planned, report only a material change (a new deadline, a
  new model generation, a lifted limitation) and name it.

## Questions

Answer each question; "nothing material found" with the sources searched is a
complete answer.

1. **Successors.** For each model, is a newer version or same-family successor
   generally available and present in the catalog data? Would it visibly change
   the demo's output or story?
2. **Lifecycle.** Retirement or deprecation dates for each model, API version,
   SDK API the demo calls, and preview feature. Which previews went GA, changed
   behavior, or were withdrawn?
3. **Breaking changes.** Between each pinned SDK version and the latest, which
   release-note entries touch APIs this demo calls (cite the demo's
   `file:line`)? Ignore unrelated churn.
4. **Capability news.** Within the window, which new features in the showcased
   capability would make this demo's point stronger for a customer audience?
5. **Recorded limitations.** For each workaround, exception, or "not supported"
   note in the fingerprint, does the limitation still hold?
6. **Dated claims.** Do the fingerprint's prices, limits, and "new" or
   "latest" claims still hold today? For each expiring date (promotion end,
   billing start, preview end, retirement), what happens after it?
7. **Premise.** Is the demo's core message still true and distinctive, or has a
   native feature or better approach superseded it?
8. **Dataset coverage** (only when the fingerprint lists a dataset with a
   coverage range): which qualifying events happened after its last covered
   date, with primary sources?

## Budget and stop

Start with about 15 retrieval calls, counting none for sweep items you reuse.
Extend only for a decision-critical gap on a fix or retire candidate. Stop when
every question is answered, answered as "nothing material found", or blocked.

Rate confidence per claim. **A**: a primary source plus a live check of the
same claim from the state checks. **B**: a primary source. **C**: secondary
sources only. A claim that something is available to this demo needs the
catalog data or implementation evidence; an announcement alone is C.

## Output

Return only this Markdown:

```markdown
## {folder}

**Proposed verdict:** Keep | Fix | Refresh | Extend | Retire: one-sentence reason

### Findings

#### {short title}
- subject: model | deployment | api | sdk | claim | limitation | capability |
  premise | dataset | live | catalog, then the current dependency it concerns
  (for example `model gpt-image-2`)
- kind: fix | refresh | extend | retire
- shared with: demo folders sharing the same dependency, or none
- claim: one or two sentences
- evidence:
  - [Source title](url): published or updated date: evidence type
    (documentation | announcement | release notes | catalog | live check):
    supporting passage of at most two sentences
- confidence: A | B | C, and what was live-verified
- deadline: YYYY-MM-DD or none
- impact: high | medium | low: what changes for the audience
- effort: S | M | L
- repo touchpoints: file:line list
- proposed change: scope, files, and what stays out of scope
- acceptance: checkable outcomes
- throw away if: one sentence
- relates to: an existing radar issue number, with what is new, or none

### Checked, nothing material
- question number: sources searched

### Coverage ledger
| Source class | Tool | Status | Results | URLs | Gap |
| --- | --- | --- | --- | --- | --- |
| Microsoft Learn, announcements, release notes, package metadata, ... | tool used | ok, empty, or failed | count | urls | what stayed unknown |

### Gaps
- unanswered or blocked items, with the reason
```
