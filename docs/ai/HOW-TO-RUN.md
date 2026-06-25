# How to Run the AI Pipeline

This guide explains how to manually trigger each step of the feature or bug fix pipeline using **Claude Code** (VS Code extension / CLI) or **Codex CLI** (OpenAI terminal agent).

Pipeline definitions and agent roles live in:
- `docs/ai/pipeline.md` — sequencing, gates, and escalation rules
- `docs/ai/agents/` — individual agent prompts
- `AGENTS.md` — project rules (read automatically by both tools)

---

## Before You Start

1. Copy the relevant template and fill it in:
   - Feature: `docs/ai/feature-requests/template.md` → save as `docs/ai/feature-requests/YYYY-MM-DD-my-feature.md`
   - Bug: `docs/ai/bug-reports/template.md` → save as `docs/ai/bug-reports/YYYY-MM-DD-my-bug.md`

2. Commit the filled-in file before starting the pipeline.

---

## Feature Pipeline

```
Planner → Test Writer → Builder → Reviewer
```

### Claude Code (VS Code extension or CLI)

Run all steps in **the same conversation** — each step reads prior outputs from the conversation history.

| Step | Command |
|---|---|
| 1. Planner | `/project:feature-plan docs/ai/feature-requests/my-feature.md` |
| 2. Test Writer | `/project:feature-tests docs/ai/feature-requests/my-feature.md` |
| 3. Builder | `/project:feature-build docs/ai/feature-requests/my-feature.md` |
| 4. Reviewer | `/project:feature-review docs/ai/feature-requests/my-feature.md` |

**Human gates:**
- After Step 1: Review the plan. Too large? Tell Claude to split it. Looks good? Continue.
- After Step 2: Confirm tests are committed and fail for the right reason. Then continue.
- After Step 4: Act on the reviewer's recommendation (approve / approve with changes / reject).

**On rejection:** The slash command output tells you exactly what to do next.

---

### Codex CLI

Codex runs each step as a **separate task** (no shared conversation). Save outputs to files between steps so each step can read the previous one.

**Recommended working file:** `docs/ai/runs/wip-[feature-name].md` — overwrite it at each step.

#### Step 1 — Planner

```
codex "Read docs/ai/agents/planner.md for your role and output format. Read AGENTS.md for project rules. Read the feature request at docs/ai/feature-requests/my-feature.md. Follow the planner instructions exactly. Save your full output to docs/ai/runs/wip-my-feature.md."
```

> **Human gate:** Review `docs/ai/runs/wip-my-feature.md`. If approved, continue.

#### Step 2 — Test Writer

```
codex "Read docs/ai/agents/test-writer.md for your role. Read AGENTS.md, docs/ai/feature-requests/my-feature.md, and docs/ai/runs/wip-my-feature.md (the planner output). Follow the test-writer instructions exactly. Append your output to docs/ai/runs/wip-my-feature.md."
```

> **Human gate:** Confirm tests fail before continuing.

#### Step 3 — Builder

```
codex "Read docs/ai/agents/builder.md for your role. Read AGENTS.md, docs/ai/feature-requests/my-feature.md, and docs/ai/runs/wip-my-feature.md (planner + test writer outputs). Implement the feature. Run npm run test, npm run lint, npm run build. Append your output to docs/ai/runs/wip-my-feature.md."
```

#### Step 4 — Reviewer

```
codex "Read docs/ai/agents/reviewer.md for your role. Read AGENTS.md, docs/ai/feature-requests/my-feature.md, docs/ai/runs/wip-my-feature.md, and run git diff main. Follow the reviewer instructions exactly. Append your output to docs/ai/runs/wip-my-feature.md."
```

---

## Bug Fix Pipeline

```
Triage → Regression Test → Bug Fixer → Bug Reviewer
```

### Claude Code

Run all steps in **the same conversation**.

| Step | Command |
|---|---|
| 1. Triage | `/project:bug-triage docs/ai/bug-reports/my-bug.md` |
| 2. Regression Test | `/project:bug-test docs/ai/bug-reports/my-bug.md` |
| 3. Bug Fixer | `/project:bug-fix docs/ai/bug-reports/my-bug.md` |
| 4. Bug Reviewer | `/project:bug-review docs/ai/bug-reports/my-bug.md` |

**Human gates:**
- After Step 1: Is the bug confirmed? Missing info? Stop and ask the reporter.
- After Step 2: Does the test fail for the right reason? Passes already? Escalate.
- After Step 4: Act on the reviewer's recommendation.

---

### Codex CLI

#### Step 1 — Triage

```
codex "Read docs/ai/agents/bug-triage.md for your role. Read AGENTS.md and docs/ai/bug-reports/my-bug.md. Follow the triage instructions. If the bug cannot be confirmed, stop and say so. Save your output to docs/ai/runs/wip-my-bug.md."
```

#### Step 2 — Regression Test

```
codex "Read docs/ai/agents/bug-regression-test.md for your role. Read AGENTS.md, docs/ai/bug-reports/my-bug.md, and docs/ai/runs/wip-my-bug.md (triage output). Write a failing regression test. Append your output to docs/ai/runs/wip-my-bug.md."
```

#### Step 3 — Bug Fixer

```
codex "Read docs/ai/agents/bug-fixer.md for your role. Read AGENTS.md, docs/ai/bug-reports/my-bug.md, and docs/ai/runs/wip-my-bug.md (triage + regression test). Apply the minimal fix. Run npm run test, npm run lint, npm run build. Append your output to docs/ai/runs/wip-my-bug.md."
```

#### Step 4 — Bug Reviewer

```
codex "Read docs/ai/agents/bug-reviewer.md for your role. Read AGENTS.md, docs/ai/bug-reports/my-bug.md, docs/ai/runs/wip-my-bug.md, and run git diff main. Follow the reviewer instructions. Append your output to docs/ai/runs/wip-my-bug.md."
```

---

## After a Completed Run

Save a log to `docs/ai/runs/` using the template in `docs/ai/pipeline.md > Run Logging`.

Filename: `YYYY-MM-DD_feature_my-feature.md` or `YYYY-MM-DD_bugfix_my-bug.md`

You can delete the `wip-` working file once the final log is saved.

---

## Escalation

Stop the pipeline and handle manually when:
- The reviewer rejects a third time
- A bug cannot be reproduced
- A fix requires schema changes affecting existing RLS policies
- The builder exceeds 5 fix iterations
- A feature is too large and cannot be split
- Any agent flags a security concern it cannot resolve

See `docs/ai/pipeline.md > Escalation Rules` for details.
