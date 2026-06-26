You are running Step 4 of the Feature Pipeline: Reviewer.

Read the following files for your full instructions and context:
1. `docs/ai/agents/reviewer.md` — your complete role and output format
2. `AGENTS.md` — project rules
3. Feature request: `$ARGUMENTS`

The Planner, Test Writer, and Builder outputs are earlier in this conversation — use them as your inputs.

Also run `git diff main` to get the final diff for review.

Follow the reviewer instructions exactly.

After producing your output, remind the user of next steps based on your recommendation:
- **approve** → Log the run in `docs/ai/runs/` using the template in `docs/ai/pipeline.md`.
- **approve with changes** → Run `/project:feature-build $ARGUMENTS` with your feedback as additional input.
- **reject** → Run `/project:feature-plan $ARGUMENTS` with your rejection reason as additional input. Max 2 full rejections before human escalation.
