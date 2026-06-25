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
    }, 60_000)
})
