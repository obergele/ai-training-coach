import { describe, it, expect } from 'vitest'
import { ESLint } from 'eslint'

// Regression test for bug report 2026-06-26-lint-errors.md
// The project's Definition of Done requires `npm run lint` to pass. `eslint`
// exits non-zero only on error-severity problems (warnings do not fail the
// gate), so this test asserts there are zero error-severity messages across
// the project, using the same eslint.config.mjs the lint script uses.
describe('lint gate (regression for 2026-06-26-lint-errors)', () => {
    it('reports zero ESLint errors across the project', async () => {
        const eslint = new ESLint()
        const results = await eslint.lintFiles(['.'])

        const errors = results.flatMap((result) =>
            result.messages
                .filter((message) => message.severity === 2)
                .map((message) => ({
                    file: result.filePath,
                    line: message.line,
                    rule: message.ruleId ?? 'unknown',
                    text: message.message,
                })),
        )

        const summary = errors
            .map((e) => `${e.file}:${e.line} [${e.rule}] ${e.text}`)
            .join('\n')

        expect(
            errors.length,
            `Expected no ESLint errors but found ${errors.length}:\n${summary}`,
        ).toBe(0)
        /**
         * 300s, not 60s. Measured 2026-08-21: this test lints the whole project
         * and takes ~71s on an OTHERWISE IDLE machine — already past the old
         * 60s timeout, so it failed by construction, and reliably so whenever
         * anything else was running. A wave of parallel agents each running the
         * suite turned that into a recurring false failure that cost real time
         * to chase.
         *
         * The timeout is the bandage, not the cure. This test re-runs the exact
         * work `npm run lint` does, and AGENTS.md's Definition of Done already
         * requires that script to pass — so every `npm run test` pays ~71s to
         * re-prove something the lint step proves anyway. Moving the assertion
         * out of Vitest and relying on `npm run lint` would remove that cost
         * outright. Left in place here because deleting a regression guard for
         * 2026-06-26-lint-errors.md deserves its own decision, not a drive-by.
         */
    }, 300_000)
})
