You are running Step 3 of the Feature Pipeline: Builder.

Read the following files for your full instructions and context:
1. `docs/ai/agents/builder.md` — your complete role, verification loop, and output format
2. `AGENTS.md` — project rules, conventions, and structure
3. Feature request: `$ARGUMENTS`

The Planner output (Step 1) and Test Writer output (Step 2) are earlier in this conversation — use them as your inputs.

Follow the builder instructions exactly, including the verification loop (max 5 iterations of `npm run test`, `npm run lint`, `npm run build`).

After producing your output, remind the user:
> Continue to `/project:feature-review $ARGUMENTS`.
