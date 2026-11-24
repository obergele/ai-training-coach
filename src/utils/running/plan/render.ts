import { TREADMILL_INCLINE_PCT } from './constants'
import type { Environment, Segment, Step, Structure, WorkoutKind } from './types'
import { garminZoneLabel, type Zones } from './zones'

/**
 * Title and notes for a workout, rendered from its structure (running plan
 * spec §6.8). Pure. The title is at most 60 characters and the notes at most
 * 400; the Morning Coach copies both onto the planned session (§8).
 */

export const TITLE_MAX = 60
export const NOTES_MAX = 400

export type RenderableWorkout = { kind: WorkoutKind; environment: Environment; structure: Structure }

export function formatPace(secondsPerKm: number): string {
    const t = Math.round(secondsPerKm)
    const m = Math.floor(t / 60)
    const s = t % 60
    return `${m}:${String(s).padStart(2, '0')}`
}

function formatKm(km: number): string {
    return Number.isInteger(km) ? String(km) : String(Math.round(km * 10) / 10)
}

function formatDistance(metres: number): string {
    return metres < 1000 ? `${metres} m` : `${formatKm(metres / 1000)} km`
}

function formatAmount(step: Step): string {
    if (step.distance_m !== undefined) return formatDistance(step.distance_m)
    const s = step.seconds ?? 0
    return s % 60 === 0 ? `${s / 60} min` : `${s} s`
}

const speed = (kmh: number) => `${kmh.toFixed(1)} km/h`
const paceText = ([fast, slow]: [number, number]) => (fast === slow ? `${formatPace(fast)}/km` : `${formatPace(fast)}–${formatPace(slow)}/km`)

function raceLabel(metres: number): string {
    return metres === 5000 ? '5K' : metres === 10000 ? '10K' : 'half marathon'
}

function clamp(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

const mainOf = (structure: Structure): Segment | undefined => structure.segments.find(s => s.label === 'Main')

export function renderTitle(workout: RenderableWorkout): string {
    const main = mainOf(workout.structure)
    const first = main?.steps[0]
    const hasStrides = workout.structure.segments.some(s => s.label === 'Strides')
    switch (workout.kind) {
        case 'tempo':
        case 'intervals':
            return `${main?.repeat ?? 1}×${(first?.seconds ?? 0) / 60} min`
        case 'race_pace':
            return `${main?.repeat ?? 1}×${formatDistance(first?.distance_m ?? 0)} at goal pace`
        case 'time_trial':
            return '5K time trial'
        case 'race':
            return `Race: ${raceLabel(first?.distance_m ?? 0)}`
        case 'recovery':
            return `Recovery run ${formatAmount(first ?? { kind: 'steady' })}`
        case 'long':
        case 'long_finish': {
            const total = (main?.steps ?? []).reduce((sum, s) => sum + (s.distance_m ?? 0), 0)
            const finish = workout.kind === 'long_finish' ? main?.steps[1]?.distance_m : undefined
            return finish ? `Long run ${formatDistance(total)}, last ${formatDistance(finish)} at goal pace` : `Long run ${formatDistance(total)}`
        }
        default:
            return `Easy ${formatAmount(first ?? { kind: 'steady' })}${hasStrides ? ' + strides' : ''}`
    }
}

/** "≤ 153 bpm, Z2": an HR cap with its Garmin zone, when LTHR is known. */
function capText(cap: number, lthr: number | null): string {
    const zone = garminZoneLabel(null, cap, lthr)
    return `≤ ${cap} bpm${zone ? `, ${zone}` : ''}`
}

/** An easy step's targets: "at E/km (≤ cap bpm, Z2)" outdoors; "(≤ cap bpm, Z2)" or a belt speed on the treadmill. */
function easyTargets(step: Step, lthr: number | null): string {
    const parts: string[] = []
    if (step.pace_s_per_km) parts.push(` at ${paceText(step.pace_s_per_km)}`)
    if (step.speed_kmh !== undefined) parts.push(` at ${speed(step.speed_kmh)}`)
    if (step.hr_max !== undefined) parts.push(` (${capText(step.hr_max, lthr)})`)
    return parts.join('')
}

function workPhrase(step: Step, lthr: number | null): string {
    const amount = formatAmount(step)
    if (step.hr_range) {
        const aside = [
            garminZoneLabel(step.hr_range[0], step.hr_range[1], lthr),
            step.speed_kmh !== undefined ? `start at ${speed(step.speed_kmh)}, adjust to HR` : null,
        ].filter(Boolean).join('; ')
        return `${amount} at ${step.hr_range[0]}–${step.hr_range[1]} bpm${aside ? ` (${aside})` : ''}`
    }
    if (step.speed_kmh !== undefined) return `${amount} at ${speed(step.speed_kmh)}`
    if (step.pace_s_per_km) return `${amount} at ${paceText(step.pace_s_per_km)}`
    return amount
}

function recoverPhrase(step: Step): string {
    return step.speed_kmh !== undefined ? `${formatAmount(step)} at ${speed(step.speed_kmh)}` : `${formatAmount(step)} easy jog`
}

function mainSentence(workout: RenderableWorkout, main: Segment, lthr: number | null): string {
    const [first, second] = main.steps
    if (main.repeat !== undefined && second) return `${main.repeat} × ${workPhrase(first, lthr)}, ${recoverPhrase(second)}.`
    if (workout.kind === 'race') return `Race day: ${raceLabel(first.distance_m ?? 0)} at ${first.pace_s_per_km ? paceText(first.pace_s_per_km) : 'goal pace'}.`
    if (workout.kind === 'time_trial') {
        const target = first.speed_kmh !== undefined ? ` (start at ${speed(first.speed_kmh)})` : first.pace_s_per_km ? ` (aim for ${paceText(first.pace_s_per_km)})` : ''
        return `${formatAmount(first)} all-out${target}.`
    }
    const steady = `${formatAmount(first)} easy${easyTargets(first, lthr)}`
    if (!second) return `${steady}.`
    const finish = second.speed_kmh !== undefined ? speed(second.speed_kmh) : second.pace_s_per_km ? paceText(second.pace_s_per_km) : ''
    return `${steady}, then ${formatAmount(second)} at goal pace, ${finish}.`
}

export function renderNotes(workout: RenderableWorkout, zones: Zones): string {
    const lthr = zones.hr.lthr
    const sentences: string[] = []
    if (workout.environment === 'treadmill') sentences.push(`Treadmill, ${TREADMILL_INCLINE_PCT}% incline.`)
    for (const segment of workout.structure.segments) {
        const step = segment.steps[0]
        if (segment.label === 'Warm-up') {
            const target = step.hr_max !== undefined ? ` (${capText(step.hr_max, lthr)})` : step.pace_s_per_km ? ` (${paceText(step.pace_s_per_km)})` : step.speed_kmh !== undefined ? ` (${speed(step.speed_kmh)})` : ''
            sentences.push(`${formatAmount(step)} easy${target}.`)
        } else if (segment.label === 'Cool-down') {
            sentences.push(`${formatAmount(step)} easy.`)
        } else if (segment.label === 'Strides') {
            const rest = segment.steps[1]
            sentences.push(`Then ${segment.repeat ?? 1} × ${formatAmount(step)} strides, ${rest ? formatAmount(rest) : '40 s'} easy between.`)
        } else {
            sentences.push(mainSentence(workout, segment, lthr))
        }
    }
    if (workout.kind === 'time_trial' && workout.environment === 'treadmill') {
        sentences.push('Run 5.0 km by the treadmill\'s display and press lap at the start and the end.')
    }
    const work = mainOf(workout.structure)?.steps[0]
    if ((workout.kind === 'tempo' || workout.kind === 'intervals') && workout.environment === 'outdoor' && work?.hr_range) {
        const guide = zones.guides[workout.kind][workout.environment]
        sentences.push(guide.source === 'last_time'
            ? `Last time: ${formatPace(guide.pace)}/km at that HR.`
            : `Guide pace: ${formatPace(guide.pace)}/km.`)
    }
    return sentences.join(' ')
}

export function renderWorkout(workout: RenderableWorkout, zones: Zones): { title: string; notes: string } {
    return { title: clamp(renderTitle(workout), TITLE_MAX), notes: clamp(renderNotes(workout, zones), NOTES_MAX) }
}

/** How a softened session's notes begin (Wave 2c C5); the review reads it back (Wave 3 R11). */
export const SOFTENED_PREFIX = 'Softened by your coach'

/**
 * The one easy step a softened session runs (Wave 2c C5): `minutes` at the
 * workout's own easy target (its steady part, else its warm-up or cool-down).
 * The watch sends the same step (Wave 4 W6), so the notes and the watch agree.
 */
export function softenedStep(structure: Structure, minutes: number): Step {
    const steps = structure.segments.flatMap(segment => segment.steps)
    const easy = steps.find(s => s.kind === 'steady') ?? steps.find(s => s.kind === 'warmup' || s.kind === 'cooldown')
    const step: Step = { kind: 'steady', seconds: minutes * 60 }
    if (easy?.pace_s_per_km) step.pace_s_per_km = easy.pace_s_per_km
    if (easy?.speed_kmh !== undefined) step.speed_kmh = easy.speed_kmh
    if (easy?.hr_max !== undefined) step.hr_max = easy.hr_max
    return step
}

/** A session the Morning Coach softened (Wave 2c C5): its intensity is easy and its notes open with SOFTENED_PREFIX (Wave 3 R11). */
export function isSoftenedSession(session: { intensity: string | null; notes: string | null }): boolean {
    return session.intensity === 'easy' && (session.notes ?? '').startsWith(SOFTENED_PREFIX)
}

/**
 * A run the Morning Coach softened (running plan spec §8, Wave 2c plan
 * decision C5): an easy run of `minutes`, steered by the workout's own easy
 * target, headed "Softened by your coach". `lthr` labels its cap with a
 * Garmin zone; null labels nothing.
 */
export function renderSoftened(workout: RenderableWorkout & { title: string }, minutes: number, lthr: number | null): { title: string; notes: string } {
    const step = softenedStep(workout.structure, minutes)
    const sentences = [`${SOFTENED_PREFIX} from ${workout.title}.`]
    if (workout.environment === 'treadmill') sentences.push(`Treadmill, ${TREADMILL_INCLINE_PCT}% incline.`)
    sentences.push(`${formatAmount(step)} easy${easyTargets(step, lthr)}.`)
    return { title: clamp(`Easy ${minutes} min`, TITLE_MAX), notes: clamp(sentences.join(' '), NOTES_MAX) }
}
