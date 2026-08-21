import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated Supabase CLI output (already gitignored, not project code).
    // Doubled with a `**/` prefix because these globs are anchored to this
    // config's directory, so the bare form misses the copy the Supabase CLI
    // writes inside each agent worktree.
    "supabase/.temp/**",
    "**/supabase/.temp/**",
    /**
     * Agent worktrees are separate checkouts of this same repo, created for
     * parallel tracks and already gitignored. ESLint does not read .gitignore,
     * so without this it walks into them and lints another checkout's
     * generated output as if it were project source.
     *
     * BOTH roots are listed, and both are load-bearing. `.gitignore` documents
     * two separate worktree mechanisms — `/.worktrees/` for the
     * `superpowers:using-git-worktrees` skill and `.claude/worktrees/` for the
     * Agent tool's `isolation: "worktree"` — and either produces the same
     * generated output. Ignoring only the one that happened to bite is how this
     * recurs the first time a wave uses the other mechanism.
     *
     * Found the hard way on 2026-08-21: every Wave 5 track reported 0 lint
     * errors in its own worktree, and the merged branch reported 182 — all of
     * them minified vendor code under each worktree's own
     * `supabase/.temp/start-secrets/`, which appeared only once a track started
     * the Supabase stack from inside its worktree.
     * Nothing was wrong with the code; the linter had simply been handed three
     * extra copies of the repo to scan.
     */
    ".claude/worktrees/**",
    "**/.claude/worktrees/**",
    ".worktrees/**",
    "**/.worktrees/**",
  ]),
]);

export default eslintConfig;
