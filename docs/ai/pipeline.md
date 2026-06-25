# AI Agent Pipelines

This document defines the exact sequencing, inputs, outputs, and rejection handling for both the feature creation and bug fixing pipelines.

Agents must follow `AGENTS.md` for all project rules. These pipelines define **who runs when**.

---

## Feature Creation Pipeline

```
Feature Request ──► Planner ──► Test Writer ──► Builder ──► Reviewer
                                                              │
                                              approve ◄───────┤
                                              approve w/ changes ──► Builder (re-run)
                                              reject ──► Planner (re-plan)
```

### Step 1: Planner

- **Input**: Feature request template (`docs/ai/feature-requests/`), `AGENTS.md`
- **Output**: Plan document (summary, acceptance criteria, edge cases, test plan, implementation steps, risks)
- **Prompt**: `docs/ai/agents/planner.md`
- **Gate**: Human reviews plan before proceeding. If the feature is too large, the planner must split it into smaller feature requests.

### Step 2: Test Writer

- **Input**: Feature request, planner output, `AGENTS.md`
- **Output**: Failing test files, list of expected failures, assumptions
- **Prompt**: `docs/ai/agents/test-writer.md`
- **Gate**: Tests must be committed and runnable (even if failing) before builder starts.

### Step 3: Builder

- **Input**: Feature request, planner output, test writer output, `AGENTS.md`
- **Output**: Implementation, files changed, commands run, remaining risks
- **Prompt**: `docs/ai/agents/builder.md`
- **Gate**: All tests, lint, and build must pass. Max 5 fix iterations before escalating.

### Step 4: Reviewer

- **Input**: Feature request, planner output, test writer output, git diff, test/lint/build results, `AGENTS.md`
- **Output**: Blocking issues, non-blocking improvements, test gaps, security concerns, final recommendation
- **Prompt**: `docs/ai/agents/reviewer.md`

### On Rejection

| Reviewer decision | Action |
|---|---|
| **Approve** | Done. Log the run in `docs/ai/runs/`. |
| **Approve with changes** | Builder re-runs with reviewer feedback as additional input. Then re-review. |
| **Reject** | Return to Planner with rejection reason. The planner re-plans and the full pipeline re-runs. Max 2 full rejections before escalating to human. |

---

## Bug Fixing Pipeline

```
Bug Report ──► Triage ──► Regression Test ──► Bug Fixer ──► Bug Reviewer
                                                                │
                                                 approve ◄──────┤
                                                 approve w/ changes ──► Bug Fixer (re-run)
                                                 reject ──► Triage (re-analyze)
```

### Step 1: Bug Triage

- **Input**: Bug report template (`docs/ai/bug-reports/`), `AGENTS.md`
- **Output**: Observed vs. expected behavior, affected files, reproduction path, what test should fail
- **Prompt**: `docs/ai/agents/bug-triage.md`
- **Gate**: If the bug cannot be reproduced from the description, stop and ask the reporter for more information. Do not proceed with guesses.

### Step 2: Regression Test Writer

- **Input**: Bug report, triage output, `AGENTS.md`
- **Output**: A failing test that reproduces the bug
- **Prompt**: `docs/ai/agents/bug-regression-test.md`
- **Gate**: The test must fail for the right reason (matching the bug description). If it passes, the bug is either already fixed or the test is wrong — escalate.

### Step 3: Bug Fixer

- **Input**: Bug report, triage output, regression test, `AGENTS.md`
- **Output**: Minimal fix, files changed, confirmation that regression test now passes
- **Prompt**: `docs/ai/agents/bug-fixer.md`
- **Gate**: Regression test passes. Full test suite passes. Lint and build pass.

### Step 4: Bug Reviewer

- **Input**: Bug report, triage output, regression test, git diff, test/lint/build results, `AGENTS.md`
- **Output**: Whether bug was reproduced, fix minimality, nearby behavior impact, similar cases, final recommendation
- **Prompt**: `docs/ai/agents/bug-reviewer.md`

### On Rejection

Same pattern as feature pipeline. Max 2 full rejections before human escalation.

---

## Run Logging

After each completed pipeline run (approve or final rejection), save a log to `docs/ai/runs/`:

**Filename**: `YYYY-MM-DD_<type>_<short-description>.md`

**Contents**:
```markdown
# [Feature/Bug] Run: <title>

- **Date**: YYYY-MM-DD
- **Type**: feature | bug-fix
- **Result**: approved | approved-with-changes | rejected
- **Iterations**: <number of review cycles>

## Input
[Link or copy of the feature request / bug report]

## Agent Outputs
### Planner/Triage
[Summary]
### Test Writer / Regression Test
[Summary + test file paths]
### Builder / Bug Fixer
[Summary + files changed]
### Reviewer
[Final review output]

## Files Changed
- path/to/file1.tsx
- path/to/file2.ts

## Notes
[Any escalations, human decisions, or deviations from the pipeline]
```

---

## Escalation Rules

The pipeline must stop and escalate to a human when:

1. The reviewer rejects a third time (2 re-runs failed).
2. A bug cannot be reproduced.
3. The fix or feature requires a Supabase schema change that affects existing RLS policies or data ownership rules.
4. The builder loop exceeds 5 iterations without passing.
5. The planner determines a feature is too large and cannot be split.
6. Any agent encounters a security concern it cannot resolve (e.g., need for service role key access, unclear data sensitivity).
