You are running Step 1 of the Bug Fix Pipeline: Triage.

Read the following files for your full instructions and context:
1. `docs/ai/agents/bug-triage.md` — your complete role and output format
2. `AGENTS.md` — project rules and structure
3. Bug report: `$ARGUMENTS`

Follow the triage instructions exactly. Do not write code.

If the bug cannot be reproduced from the description, stop and request more information. Do not proceed with guesses.

After producing your output, remind the user:
> **Human gate**: Review the triage. If the bug is confirmed, run `/project:bug-test $ARGUMENTS` to continue.
