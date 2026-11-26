import { describe, it, expect } from 'vitest'
import { REVIEW_SYSTEM_PROMPT, reviewRetryMessage } from './prompt'

describe('REVIEW_SYSTEM_PROMPT (§7.8)', () => {
    it('quotes the limits code enforces, so the model never spends its retry on a known rule', () => {
        for (const rule of ['at most 3', 'from -2 to +0.5 VDOT', 'at least 0.6 of it', 'more than 20% of moving time', 'above 5%', 'within 21 days']) {
            expect(REVIEW_SYSTEM_PROMPT).toContain(rule)
        }
    })

    it('teaches the principles of §7.8', () => {
        for (const principle of ['Never make one up', 'Protect the long run', 'Heat, hills', 'uncorrected treadmill run', 'Prefer easing a run to cutting fitness', 'Raise fitness only on evidence', 'staying under the HR ceiling matters more than the pace']) {
            expect(REVIEW_SYSTEM_PROMPT).toContain(principle)
        }
    })
})

describe('reviewRetryMessage (§7.7)', () => {
    it('sends the violations back, with the rejected reply when there was one', () => {
        expect(reviewRetryMessage(null, ['The response was declined.'])).toBe(
            'Your previous response for this brief could not be used:\n- The response was declined.\n\nReturn the review for this brief.',
        )
        const rejected = { assessment: 'a', operations: [], rationale: 'r' }
        const message = reviewRetryMessage(rejected, ['cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).'])
        expect(message).toContain('- cutback_next_week: next week cannot be a cutback')
        expect(message).toContain(JSON.stringify(rejected))
        expect(message).toContain('Return a corrected review. Change only what the rules require.')
    })
})
