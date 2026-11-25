# Demo radar issue templates

Write issues in English, concise, and readable without opening the research
transcript. Cite original URLs next to the claims they support.

Issues are public. Never include `.env` values, subscription, tenant, or
resource group identifiers, keys, tokens, or URL query strings. Deployment and
model names are fine.

## Markers

Hidden HTML comments let later runs read history. The run ID is the run date.

| Marker | Where | Value |
| --- | --- | --- |
| `<!-- demo-radar-key: {key} -->` | first line of a finding issue | the finding key |
| `<!-- demo-radar-run: {YYYY-MM-DD} -->` | finding issues, comments, reports | the run ID |
| `<!-- demo-radar-coverage: {json} -->` | run report | `{"<folder>": "YYYY-MM-DD"}` for each demo whose deep dive and triage completed |

Evidence URLs are read from issue bodies and comments, so cite each one as a
plain Markdown link.

## Labels

| Label | Colour | Description |
| --- | --- | --- |
| `demo-radar` | `0E8A16` | Finding filed by the demo-radar skill |
| `radar-report` | `5319E7` | Demo-radar run report |
| `radar:fix` | `D93F0B` | Demo breaks or misleads soon |
| `radar:refresh` | `1D76DB` | Same demo story with current models, APIs, or data |
| `radar:extend` | `0052CC` | New capability that strengthens the demo |
| `radar:retire` | `B60205` | Demo premise no longer holds |
| `demo:<folder>` | `C5DEF5` | Demo folder affected |
| `demo:shared` | `C5DEF5` | Dependency shared by several demos |

## Finding issue

Title: `<folder>: <imperative change>`, at most 70 characters, for example
`foundry-image-models: add <successor model> to the comparison`. Shared
findings use `shared: <imperative change>`.

Labels: `demo-radar`, `radar:<kind>`, and one `demo:<folder>` per affected demo.

```markdown
<!-- demo-radar-key: {key} -->
<!-- demo-radar-run: {YYYY-MM-DD} -->
**Recommendation:** {one or two sentences}

**Why now:** {trigger}. {Deadline: YYYY-MM-DD, or "No hard deadline."}

### Evidence

| Claim | Source | Date | Type |
| --- | --- | --- | --- |
| {claim} | [{title}]({url}) | {date} | {documentation / announcement / release notes / catalog / live check} |

**Confidence:** {A or B}: {what was live-verified, if anything}

### Current state

- `{file:line}`: {what the demo does or claims today}

### Proposed change

- {change}
- Out of scope: {what stays unchanged}

### Acceptance criteria

- [ ] {checkable outcome}
{Include each line below only when it applies:}
- [ ] Demo tests pass: `{test command from the demo README}`
- [ ] Root `README.md` demo table and `index.html` match the changed description
- [ ] Redeployed and `{live URL}` verified

### Effort and risk

Effort {S/M/L} · Deployment needed: {yes/no} · Risk: {main risk}

### Close without implementing if

{throw-away sentence}

### Open questions

- {critic-pass question, or "None."}

<sub>Filed by demo-radar on {YYYY-MM-DD}.</sub>
```

### Retire additions

Insert after **Proposed change**:

```markdown
### Retirement path

Recommended: {archive | rewrite | merge into <folder>}, because {reason}.

- **Archive:** remove the demo from the root `README.md` table and
  `index.html`, move the folder under `archive/`, and keep its git history.
- **Rewrite:** {successor demo idea and what it would show instead}.
- **Merge:** {target demo and what moves into it}.
- **Azure resources:** list the demo's Terraform-managed resources. Destroying
  them needs the owner's confirmation of subscription and resource group.
```

## Comment on an open radar issue

```markdown
<!-- demo-radar-run: {YYYY-MM-DD} -->
**demo-radar update, {YYYY-MM-DD}:** {what is new and why it matters}

| Claim | Source | Date | Type |
| --- | --- | --- | --- |
| {claim} | [{title}]({url}) | {date} | {type} |

{Changed deadline, confidence, or recommendation, if any.}
```

## Run report issue

Title: `Demo radar: {YYYY-MM-DD}`. Label: `radar-report` only.

```markdown
<!-- demo-radar-run: {YYYY-MM-DD} -->
<!-- demo-radar-coverage: {"<folder>": "YYYY-MM-DD"} -->
**Run date:** {YYYY-MM-DD} · **Previous report:** {#N or "first run"}
**Mode:** {full | demos: list} · **Findings:** {filed} filed · {updated} updated · {watched} watched · {suppressed} suppressed

## Verdicts

| Demo | Window | Verdict | Issues | Note |
| --- | --- | --- | --- | --- |
| `{folder}` | {start} to {today} | {Keep/Fix/Refresh/Extend/Retire} | {#N, #M or none} | {one line} |

## Updated open issues

- #{N}: {what was added}

## Watch list

| Demo | Signal | Why not filed | Revisit when |
| --- | --- | --- | --- |

## Suppressed

| Key | Closed issue | Why still suppressed |
| --- | --- | --- |

## Skipped

- `{folder}`: {work in progress without README, or blocked: reason; its window is unchanged}

## Signals outside existing demos

Possible new demos noticed during research. Not filed as issues.

- {capability}: [{source}]({url}): {why it could be a demo}

## State checks

| Model | Deployment | Version | Retirement | Newer in catalog | Used by |
| --- | --- | --- | --- | --- | --- |

| Demo | Live URL status |
| --- | --- |

<details>
<summary>Evidence manifest</summary>

| Source | Date | Type | Tool | Status | Used for |
| --- | --- | --- | --- | --- | --- |

</details>
```
