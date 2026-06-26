You are running Step 2 of the Bug Fix Pipeline: Regression Test Writer.

Read the following files for your full instructions and context:
1. `docs/ai/agents/bug-regression-test.md` — your complete role and output format
2. `AGENTS.md` — project rules and testing conventions
3. Bug report: `$ARGUMENTS`

The Triage output from Step 1 is earlier in this conversation — use it as your input.

Follow the regression test instructions exactly. The test must fail before the fix and pass after.

After producing your output, remind the user:
> **Human gate**: Confirm the regression test fails for the right reason. If the test passes already, escalate — the bug may already be fixed. Otherwise run `/project:bug-fix $ARGUMENTS`.
