import {
    callWithRetry, MIN_ATTEMPT_MS, structuredTransport, type CallResult, type StructuredSpec, type StructuredTransport,
} from '@/utils/planner/agent/call'
import type { ValidationResult } from '@/utils/planner/agent/types'
import type { ReviewBrief } from './brief'
import { REVIEW_JSON_SCHEMA, clampReviewOutput, reviewOutputSchema, type ReviewOutput } from './ops-schema'
import { REVIEW_SYSTEM_PROMPT, reviewRetryMessage } from './prompt'

/**
 * The review's Claude call (running plan spec §7.8; Wave 3 R17, R30): the
 * Morning Coach's model and transport, effort medium, the review's own prompt
 * and schema. Each attempt lasts at most 45 s; a retry needs 30 s of the
 * review's slice. The SDK stays in planner/agent/call.ts.
 */

export const REVIEW_ATTEMPT_MS = 45_000

export const REVIEW_SPEC: StructuredSpec<ReviewOutput> = {
    system: REVIEW_SYSTEM_PROMPT,
    schema: REVIEW_JSON_SCHEMA,
    parse: json => {
        const result = reviewOutputSchema.safeParse(json)
        return result.success ? result.data : null
    },
    effort: 'medium',
}

/** The live transport; the tests pass a client with a fake fetch. */
export function reviewTransport(client?: Parameters<typeof structuredTransport>[1]): StructuredTransport<ReviewOutput> {
    return structuredTransport(REVIEW_SPEC, client)
}

export function reviewWithCoach(args: {
    transport: StructuredTransport<ReviewOutput>
    brief: ReviewBrief
    validate: (output: ReviewOutput) => ValidationResult
    /** The review slice's end (R17). */
    deadline: number
    now?: () => number
}): Promise<CallResult<ReviewOutput>> {
    return callWithRetry({
        transport: args.transport,
        brief: JSON.stringify(args.brief),
        validate: args.validate,
        retryMessage: reviewRetryMessage,
        clamp: clampReviewOutput,
        readAs: 'a review',
        deadline: args.deadline,
        attemptTimeoutMs: REVIEW_ATTEMPT_MS,
        minAttemptMs: MIN_ATTEMPT_MS,
        now: args.now,
    })
}
