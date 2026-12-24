# CrewWard role-task definitions

Status: proposed initial team roster; **not scheduled or activated by this document.** Read [team operating rulebook](team-rules.md) and `AGENTS.md` from the authorized current integration branch on every run. The owner may approve particular roles separately. No task is created, no schedule is assumed, no provider login, credential or repository migration follows from this file.

The first CrewWard environment must be separately verified and authorized for the repo and exact branch. The current personal import repository is `gideonkchan/crewward`; do not infer a saved CrewWard cloud configuration from the Manager's availability. All named project tasks use existing Codex allowance, no paid service or new settings without authorization.

## Initial team and lane boundaries

| Proposed role | Responsibility | Owned paths and boundaries | Cadence |
|---|---|---|---|
| CrewWard PM | Product priorities, roadmap, acceptance criteria, queue arbitration and owner decision routing | Official product docs and product plan; read code/evidence, do not modify dev lanes without named assignment | Owner to approve |
| CrewWard Developer 1 — Owner workflow | User-visible team/task/meeting/owner experience; local prototypes and offline checks | `site/` workflow UIs, role roster, task inbox, meeting views, associated `test/` and docs; no authorization or provider connector changes without routed review | Owner to approve |
| CrewWard Developer 2 — Connections and reliability | Verified provider adapters, secure owner pairing, mailbox and provenance, usage measurement | `private-pilot/`, `manager-bridge/`, `pilot/`, pairing/mailbox/usage modules, related tests and docs; mock mode, no live connection, credential or deploy without approved route | Owner to approve |
| CrewWard QA / Reviewer | Fresh independent exact-head review; user workflow, security/privacy, state/receipt and accessibility verification | Read all intended diffs, local synthetic tests in separate worktree; never modify author's branch, authorize, approve or merge, no live/customer data | On demand first; recurring only if owner approves |
| Codex Manager — integration coordination (existing role) | Verify claims and receipts, handoffs, integration order, gates, CA reporting, safe concurrency, account/queue health | Cross-role read and approved coordination; existing role's owner-defined responsibilities remain unchanged. No merge or approval. No new task/schedule implied. | Existing authorized cadence unchanged |

File ownership is a starting division, not permission to edit a high-risk surface. Shared files (for example `site/private-desk.mjs`, app entry points, package manifest, core public CSS and shared domain state) have one writer at a time, named in the accepted assignment. Developer 1 and Developer 2 request the PM's coordination before touching the other's files. The reviewer tests and reports; the assigned author implements fixes. The Manager coordinates the authorized owner/Integrator handoff.

For the first trial, QA may independently review the oldest unreviewed ready CrewWard PR if the PM or Manager explicitly assigns it. Work neither reopens nor merges a PR automatically. The reviewer must be identifiable and independent from the author; automated review availability is not assumed.

## Stateless recurring-run template

The final scheduled task prompt should be short and stable. Read the up-to-date rulebook and your own card/selected journal each time. Example pointer (prepare separately for each authorized role; do not schedule this template):

```text
You are [CrewWard] <exact role slug> on the existing Codex allowance.
At entry, verify the actual previous run is terminal (or this is the independently verified new first run), the current authorized CrewWard
environment and integration SHA, current AGENTS.md, docs/ops/team-rules.md,
and your card in docs/ops/role-tasks.md. Read your current role journal in the
assigned state branch and determine the exact live claim.
If active, missing or uncertain, do not start or retry. No duplicate writer.
Read the PM's current single-writer register, your preassigned accepted
assignment and revision, open due actions and current PM instructions.
Take only the highest-ranked eligible job explicitly preassigned to you.
Do not self-claim unassigned work; report no eligible assignment instead.
Follow Rules 1–14.
Use synthetic tests by default. No new credentials, spend, live calls,
publication, deployment, outreach, changes to account or schedule, draft PR,
approval or merge. Record actual result, exact evidence, blocker and next step.
Commit the journal last, verify the remote head, and post the authorized handoff.
```

## Suggested journal shape

A journal is role-owned, short, and separate from product branches. The Manager will seed exact state branches only after role approval. Example initial branch convention: `codex/state-crewward-<role-slug>`; file `docs/ops/journals/<role-slug>.md`. No actual journal branch, role or scheduler is established by publishing this reference.

```yaml
Role: <approved exact slug>
Run: <idle | in progress | finished> <UTC>
Run ID: <exact trusted runtime ID or Unknown>
Prior turn: <exact ID + known terminal result or Unknown>
Rules at: <full authorized base SHA>
Claim: <job ID, PM assignment revision, run ID, branch, conditional journal revision>
Paused: <no | new work paused, named reason | hard hold, named reason>
Schedule: <verified cadence, on-demand, or Unknown>
Cursor: <last verified UTC / issue reference>
Ready:
  - <ranked accepted job and scope>
In progress:
  - <actual doer + exact claim>
Waiting:
  - <job, named blocker, proof link, next UTC check>
Handoff:
  - <exact branch/head, tests, remaining review, recipient>
Done:
  - <closed job with exact receipt>
Next:
  - <one concrete next step and earliest honest check>
```

The runtime's actual terminal state and the journal's conditional claim must agree before new work. An old or stale heartbeat alone is not a license to admit a second writer. A run with no eligible work reports its named reason; it never claims work was active because a task fired.

## First owner-approved activation checklist

- Confirm the project repo and base route, saved Cloud environment and its access, and the role's permissions. No credentials copied into prompts.
- Name one accountable PM, each accepted writer and independent reviewer; seed their role-specific journal without changing unrelated roles.
- Pick a measured cadence appropriate to allowance and queue, not copied blindly from Claude's hourly schedule. Start with one on-demand run per lane and verify exact first terminal receipts and journal writes. Only the owner may approve the actual recurring task/schedule.
- Seed and verify the PM-owned shared assignment register with one owner per issue and explicitly authorized path set. Reconcile issue fields with the register. Verify that each first admitted role reports its exact rules SHA and one relevant rule from each of `AGENTS.md`, `team-rules.md` and `role-tasks.md` before coding.
- Run an isolated synthetic competing-claim test before permitting two concurrent writing roles: two roles target the same fixture issue/path; exactly one assignment succeeds, the rejected role makes zero job writes, and a stale/ambiguous register revision stops rather than admitting a writer. Also verify a disjoint pair can proceed, and reassignment requires trusted old terminal receipt plus reconciled prior handoff. Record actual evidence; a proposed procedure is not proven mutual exclusion. Verify each stage and keep recovery safe. Leave provider connections disabled until separately authorized real proof gates in the rulebook are met.
