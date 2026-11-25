---
name: create-demo
description: >-
  Create a new Azure Bits demo from a feature, model, or announcement. Use
  for a new demo folder, from the first runnable preview to its catalog entry.
---

# Create a demo

1. **Define what the audience will see.** Before creating files, finish this
   sentence: "The audience will ___ and see ___, which demonstrates ___."
   Pick one action and an observable result (for example, two answers arriving
   independently, or a tool run producing a downloadable report). Find the
   closest demo in the [catalog](../../../README.md#demo-directory) and name
   what to reuse. If a link or announcement is the starting point, use
   [web-research](../web-research/SKILL.md) to check the claim against its source.
   For live Foundry models, distinguish an announcement from an existing
   deployment in the target account and region. If you cannot verify the
   latter, name the gap instead of promising live support.

2. **Choose the runtime.** Static content can stay frontend-only. For Azure
   calls, use a Python backend with managed identity as required by
   [AGENTS.md](../../../AGENTS.md). Ask whether the user wants infrastructure
   unless they have already answered. Distinguish preparing Terraform from
   applying it. If hosting is requested, use
   [aca-web-publish](../aca-web-publish/SKILL.md) to agree on resources and
   readers before deployment. A local preview need not wait for cloud approval.

3. **Build the smallest runnable example.** Keep it in one top-level folder.
   For a browser demo, use [azure-demo-frontend](../azure-demo-frontend/SKILL.md).
   Start with one representative input and the result from step 1. When live
   access is unavailable, label fixtures at the action and the result (e.g.
   "Show sample results"), or disable the live action and explain why. Preview
   must run without Azure credentials or inference calls; live failures must
   remain errors, not silently become sample successes.

4. **Prove the primary action.** Run it from the documented local start
   command. Exercise the success and relevant failure paths. If deployment
   was authorized, verify the same action end to end using the intended
   reader identity; a health response or sign-in redirect isn't a live demo
   result. If sign-in or a billable call hasn't been authorized or exercised,
   report exactly what remains unverified.

5. **Publish the catalog entry, not a promise.** Document prerequisites,
   configuration, local run instructions, and how to reproduce the result in
   the demo README. Cross-check it, the [root demo table](../../../README.md#demo-directory),
   and the [interactive catalog](../../../index.html) against the implementation:
   defaults versus limits, model names, preview versus live, and reader access.
   Link local instructions or source when there is no deployment. If the demo
   is served directly on Pages, include just its public assets in the
   [Pages build](../../../.github/workflows/pages.yml) and verify its catalog
   link against the assembled site. Hand back the entry point, what the
   audience can try, and what you actually observed.
