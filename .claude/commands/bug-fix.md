You are running Step 3 of the Bug Fix Pipeline: Bug Fixer.

Read the following files for your full instructions and context:
1. `docs/ai/agents/bug-fixer.md` — your complete role and output format
2. `AGENTS.md` — project rules and conventions
3. Bug report: `$ARGUMENTS`

The Triage output (Step 1) and Regression Test output (Step 2) are earlier in this conversation — use them as your inputs.

Follow the bug fixer instructions exactly:
- Apply the minimal fix
- Confirm the regression test now passes
- Run the full suite: `npm run test`, `npm run lint`, `npm run build`

After producing your output, remind the user:
> Continue to `/project:bug-review $ARGUMENTS`.
