import { describe, it, expect } from 'vitest'
import { SYSTEM_PROMPT, briefMessage, retryMessage } from './prompt'
import { buildBrief } from './brief'
import { agentPlan, baseInputs } from './__fixtures__/fixtures'
import { FREEZE_MINUTES, MAX_HARD_PER_DAY, MAX_SESSIONS_PER_DAY, MAX_SESSIONS_PER_WINDOW, MAX_SESSION_MINUTES, MIN_SESSION_MINUTES } from './types'
import { HRV_BASELINE_NIGHTS } from './hrv'
import { GYM_MINUTES, GYM_TODAY_MINUTES } from './gym-rules'

describe('SYSTEM_PROMPT', () => {
    it('states every rule the validator enforces, with the validator’s own numbers', () => {
        expect(SYSTEM_PROMPT).toContain(`${FREEZE_MINUTES} minutes after today.local_time`)
        expect(SYSTEM_PROMPT).toContain(`${MIN_SESSION_MINUTES}–${MAX_SESSION_MINUTES} minutes`)
        expect(SYSTEM_PROMPT).toContain(`At most ${MAX_SESSIONS_PER_DAY} sessions on a day`)
        expect(SYSTEM_PROMPT).toContain(`at most ${MAX_HARD_PER_DAY} hard session`)
        expect(SYSTEM_PROMPT).toContain(`At most ${MAX_SESSIONS_PER_WINDOW} sessions across the seven days`)
    })

    it('teaches the running plan the validator enforces (running plan spec §8)', () => {
        expect(SYSTEM_PROMPT).toContain('Running plan (when running is not null)')
        expect(SYSTEM_PROMPT).toContain('with running_workout_id set to its workout_id')
        expect(SYSTEM_PROMPT).toContain('Never add a run.')
        expect(SYSTEM_PROMPT).toContain('To soften a run, set intensity easy and duration_minutes at most its est_minutes.')
        expect(SYSTEM_PROMPT).toContain('The race (fixed_date set) goes on fixed_date, exactly as prescribed.')
        expect(SYSTEM_PROMPT).toContain('name it and give the reason in changes')
        expect(SYSTEM_PROMPT).toContain('Space the runs out')
        expect(SYSTEM_PROMPT).toContain('the long run (slot 2) on a day with room for it')
        expect(SYSTEM_PROMPT).toContain('The app writes each run\'s title and notes')
        expect(SYSTEM_PROMPT).toContain('It is never softened.')
        expect(SYSTEM_PROMPT).toContain('may instead wait for a later morning; leaving it out then needs no reason')
        expect(SYSTEM_PROMPT).toContain('with the same intensity and duration_minutes; the title and notes you give do not matter')
        expect(SYSTEM_PROMPT).toContain('A run is matched differently: see Running plan.')
    })

    it('teaches hrv_check: swap a quality run on a low morning, soften only when no swap is left (HRV spec §8)', () => {
        expect(SYSTEM_PROMPT).toContain('For runs, hrv_check comes first: see Running plan.')
        expect(SYSTEM_PROMPT).toContain(`hrv_check compares last night's HRV with the athlete's own ${HRV_BASELINE_NIGHTS} nights before it.`)
        expect(SYSTEM_PROMPT).toContain('A quality run is a run prescribed moderate or hard, other than the race.')
        expect(SYSTEM_PROMPT).toContain('low: no quality run today. Swap it with a later easy run of its week')
        expect(SYSTEM_PROMPT).toContain('Soften it only when its week has no easy run left, or today is its week_end.')
        expect(SYSTEM_PROMPT).toContain('If the easy run does not fit today, still move the quality run to a later day of its week.')
        expect(SYSTEM_PROMPT).toContain('Leave it out only when nothing fits, and say why.')
        expect(SYSTEM_PROMPT).toContain("normal: run today's quality run as planned.")
        expect(SYSTEM_PROMPT).toContain('unknown: readiness decides, as above: on a poor-readiness day, soften a run rather than skip it.')
        expect(SYSTEM_PROMPT).toContain('in today.guidance give last_night against mean')
    })

    it('teaches gym sessions as a length set by readiness, never a list of exercises', () => {
        expect(SYSTEM_PROMPT).toContain('Gym (sessions on an activity type with category GYM)')
        expect(SYSTEM_PROMPT).toContain('Never name exercises, sets, reps or weights')
        expect(SYSTEM_PROMPT).toContain(`A gym session on a day after today lasts exactly ${GYM_MINUTES} minutes.`)
        expect(SYSTEM_PROMPT).toContain('move the session or leave it out; never shorten it')
        expect(SYSTEM_PROMPT).toContain(`Today's gym session lasts ${GYM_TODAY_MINUTES[0]}, ${GYM_TODAY_MINUTES[1]} or ${GYM_TODAY_MINUTES[2]} minutes`)
        expect(SYSTEM_PROMPT).toContain('When you ease it, say why in today.guidance')
        expect(SYSTEM_PROMPT).toContain("The app writes each gym session's title and notes")
        expect(SYSTEM_PROMPT).toContain('Gym sessions are the exception: see Gym.')
        expect(SYSTEM_PROMPT).toContain('So is a gym session: see Gym.')
    })

    it('carries nothing that varies per run (it is the cacheable prefix)', () => {
        expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    })
})

describe('briefMessage', () => {
    it('is the brief as compact JSON', () => {
        const brief = buildBrief(baseInputs())
        expect(JSON.parse(briefMessage(brief))).toEqual(brief)
        expect(briefMessage(brief)).not.toContain('\n')
    })
})

describe('retryMessage', () => {
    it('lists each violation and quotes the rejected plan', () => {
        const text = retryMessage(agentPlan(), ['plan[0] (2026-10-13 07:00): date must be between 2026-10-06 and 2026-10-12.'])
        expect(text).toContain('- plan[0] (2026-10-13 07:00): date must be between')
        expect(text).toContain('"title":"Easy run"')
    })

    it('says the response was unusable when there is no plan to quote', () => {
        const text = retryMessage(null, ['The response was declined.'])
        expect(text).toContain('could not be used')
        expect(text).not.toContain('The rejected plan')
    })
})
