You are running Step 4 of the Bug Fix Pipeline: Bug Reviewer.

Read the following files for your full instructions and context:
1. `docs/ai/agents/bug-reviewer.md` — your complete role and output format
2. `AGENTS.md` — project rules
3. Bug report: `$ARGUMENTS`

The Triage, Regression Test, and Bug Fixer outputs are earlier in this conversation — use them as your inputs.

Also run `git diff main` to get the final diff for review.

Follow the bug reviewer instructions exactly.

After producing your output, remind the user of next steps based on your recommendation:
- **approve** → Log the run in `docs/ai/runs/` using the template in `docs/ai/pipeline.md`.
- **approve with changes** → Run `/project:bug-fix $ARGUMENTS` with your feedback as additional input.
- **reject** → Run `/project:bug-triage $ARGUMENTS` with your rejection reason as additional input. Max 2 full rejections before human escalation.
