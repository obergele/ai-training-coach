import { describe, it, expect } from 'vitest'
import { formatPace, renderNotes, renderSoftened, renderWorkout, NOTES_MAX, TITLE_MAX } from './render'
import { easyStructure, longStructure, qualityStructure, raceStructure, timeTrialStructure, type StructureContext } from './structure'
import type { Structure } from './types'
import { buildZones } from './zones'

const zones = buildZones(50, { max: 190, rest: 50, lthr: 172 })
const outdoor: StructureContext = { zones, environment: 'outdoor', vdot: 50, goalPace: 270 }
const treadmill: StructureContext = { ...outdoor, environment: 'treadmill' }

/** §6.8's own example, built by hand: a 152 bpm cap, a 171–180 band, 4:25/km last time. */
const specZones = { ...zones, guides: { ...zones.guides, intervals: { outdoor: { pace: 265, source: 'last_time' as const }, treadmill: { pace: 265, source: 'last_time' as const } } } }
const specOutdoor: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152 }] },
        { label: 'Main', repeat: 4, steps: [{ kind: 'work', seconds: 240, hr_range: [171, 180], pace_s_per_km: [265, 265] }, { kind: 'recover', seconds: 180 }] },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152 }] },
    ],
}
const specTreadmill: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152, incline_pct: 1 }] },
        { label: 'Main', repeat: 4, steps: [{ kind: 'work', seconds: 240, hr_range: [171, 180], speed_kmh: 13.6, incline_pct: 1 }, { kind: 'recover', seconds: 180, speed_kmh: 8, incline_pct: 1 }] },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152, incline_pct: 1 }] },
    ],
}

describe('renderWorkout: the spec\'s examples', () => {
    it('renders §6.8\'s outdoor 4×4 word for word', () => {
        expect(renderWorkout({ kind: 'intervals', environment: 'outdoor', structure: specOutdoor }, specZones)).toEqual({
            title: '4×4 min',
            notes: '2 km easy (≤ 152 bpm, Z2). 4 × 4 min at 171–180 bpm (Z4–Z5), 3 min easy jog. 1.5 km easy. Last time: 4:25/km at that HR.',
        })
    })

    it('renders §6.8\'s treadmill 4×4 word for word', () => {
        expect(renderWorkout({ kind: 'intervals', environment: 'treadmill', structure: specTreadmill }, specZones)).toEqual({
            title: '4×4 min',
            notes: 'Treadmill, 1% incline. 2 km easy (≤ 152 bpm, Z2). 4 × 4 min at 171–180 bpm (Z4–Z5; start at 13.6 km/h, adjust to HR), 3 min at 8.0 km/h. 1.5 km easy.',
        })
    })
})

describe('renderWorkout: every kind', () => {
    const render = (kind: Parameters<typeof renderWorkout>[0]['kind'], structure: Structure, ctx = outdoor) =>
        renderWorkout({ kind, environment: ctx.environment, structure }, zones)

    it('names Daniels\' guide pace until a session exists', () => {
        expect(render('tempo', qualityStructure('tempo_3x10', outdoor))).toEqual({
            title: '3×10 min',
            notes: '2 km easy (≤ 153 bpm, Z2). 3 × 10 min at 158–167 bpm (Z3–Z4), 2 min easy jog. 1.5 km easy. Guide pace: 4:15/km.',
        })
    })

    it('renders race pace outdoors and on the treadmill', () => {
        expect(render('race_pace', qualityStructure('rp_5k_6x800', outdoor))).toEqual({
            title: '6×800 m at goal pace',
            notes: '2 km easy (≤ 153 bpm, Z2). 6 × 800 m at 4:30/km, 2 min easy jog. 1.5 km easy.',
        })
        expect(render('race_pace', qualityStructure('rp_10k_5x1500', treadmill), treadmill)).toEqual({
            title: '5×1.5 km at goal pace',
            notes: 'Treadmill, 1% incline. 2 km easy (≤ 153 bpm, Z2). 5 × 1.5 km at 13.3 km/h, 2 min at 10.2 km/h. 1.5 km easy.',
        })
    })

    it('renders easy, strides, long and long-finish runs', () => {
        expect(render('easy_strides', easyStructure({ km: 6 }, 6, outdoor))).toEqual({
            title: 'Easy 6 km + strides',
            notes: '6 km easy at 4:54–5:52/km (≤ 153 bpm, Z2). Then 6 × 20 s strides, 40 s easy between.',
        })
        expect(render('easy', easyStructure({ minutes: 30 }, 0, treadmill), treadmill)).toEqual({
            title: 'Easy 30 min',
            notes: 'Treadmill, 1% incline. 30 min easy (≤ 153 bpm, Z2).',
        })
        expect(render('long', longStructure(12.5, 0, outdoor))).toEqual({
            title: 'Long run 12.5 km',
            notes: '12.5 km easy at 4:54–5:52/km (≤ 153 bpm, Z2).',
        })
        expect(render('long_finish', longStructure(14, 3, outdoor))).toEqual({
            title: 'Long run 14 km, last 3 km at goal pace',
            notes: '11 km easy at 4:54–5:52/km (≤ 153 bpm, Z2), then 3 km at goal pace, 4:30/km.',
        })
    })

    it('tells the treadmill time trial to trust the belt and press lap', () => {
        expect(render('time_trial', timeTrialStructure(treadmill), treadmill)).toEqual({
            title: '5K time trial',
            notes: 'Treadmill, 1% incline. 2 km easy (≤ 153 bpm, Z2). 5 km all-out (start at 15.1 km/h). 1.5 km easy. Run 5.0 km by the treadmill\'s display and press lap at the start and the end.',
        })
        expect(render('time_trial', timeTrialStructure(outdoor)).notes).toBe('2 km easy (≤ 153 bpm, Z2). 5 km all-out (aim for 3:59/km). 1.5 km easy.')
    })

    it('renders the race and a recovery run', () => {
        expect(render('race', raceStructure('half', 270))).toEqual({ title: 'Race: half marathon', notes: 'Race day: half marathon at 4:30/km.' })
        expect(render('recovery', easyStructure({ minutes: 40 }, 0, outdoor))).toEqual({
            title: 'Recovery run 40 min',
            notes: '40 min easy at 4:54–5:52/km (≤ 153 bpm, Z2).',
        })
    })
})

describe('limits', () => {
    it('formats paces as m:ss', () => {
        expect(formatPace(265)).toBe('4:25')
        expect(formatPace(360)).toBe('6:00')
        expect(formatPace(305)).toBe('5:05')
    })

    it('carries a rounded 60 seconds into the minute', () => {
        expect(formatPace(299.6)).toBe('5:00')
        expect(formatPace(359.5)).toBe('6:00')
        expect(formatPace(59.5)).toBe('1:00')
    })

    it('renders the treadmill work step when no HR is known (a belt speed, no band)', () => {
        const noHrTreadmill: StructureContext = { ...treadmill, zones: buildZones(50, { max: null, rest: null, lthr: null }) }
        const notes = (id: 'tempo_3x10' | 'intervals_4x4') =>
            renderNotes({ kind: id === 'tempo_3x10' ? 'tempo' : 'intervals', environment: 'treadmill', structure: qualityStructure(id, noHrTreadmill) }, noHrTreadmill.zones)
        expect(notes('tempo_3x10')).toBe('Treadmill, 1% incline. 2 km easy (11.1 km/h). 3 × 10 min at 14.1 km/h, 2 min at 10.2 km/h. 1.5 km easy.')
        expect(notes('intervals_4x4')).toBe('Treadmill, 1% incline. 2 km easy (11.1 km/h). 4 × 4 min at 15.7 km/h, 3 min at 10.2 km/h. 1.5 km easy.')
    })

    it('shows HR targets without a Garmin zone when LTHR is unknown', () => {
        const karvonen = buildZones(50, { max: 190, rest: 50, lthr: null })
        const ctx: StructureContext = { ...outdoor, zones: karvonen }
        expect(renderNotes({ kind: 'tempo', environment: 'outdoor', structure: qualityStructure('tempo_3x10', ctx) }, karvonen))
            .toBe('2 km easy (≤ 155 bpm). 3 × 10 min at 159–168 bpm, 2 min easy jog. 1.5 km easy. Guide pace: 4:15/km.')
    })

    it('clamps a title to 60 and notes to 400 characters', () => {
        const long: Structure = { segments: Array.from({ length: 40 }, () => ({ label: 'Cool-down' as const, steps: [{ kind: 'cooldown' as const, distance_m: 1500 }] })) }
        const out = renderWorkout({ kind: 'easy', environment: 'outdoor', structure: long }, zones)
        expect(out.notes).toHaveLength(NOTES_MAX)
        expect(out.notes.endsWith('…')).toBe(true)
        expect(TITLE_MAX).toBe(60)
    })

    it('clamps a title longer than 60 characters', () => {
        // Distances no real plan has, chosen only so the long-finish title runs past 60 characters.
        const huge: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 1234567890123456 }, { kind: 'steady', distance_m: 987654321098765 }] }] }
        const out = renderWorkout({ kind: 'long_finish', environment: 'outdoor', structure: huge }, zones)
        expect(out.title).toHaveLength(TITLE_MAX)
        expect(out.title.startsWith('Long run ')).toBe(true)
        expect(out.title.endsWith('…')).toBe(true)
    })
})

describe('renderSoftened (running plan spec §8, Wave 2c plan decision C5)', () => {
    it('turns a quality run into an easy run of the given length, steered by its warm-up cap', () => {
        expect(renderSoftened({ kind: 'intervals', environment: 'outdoor', structure: specOutdoor, title: '4×4 min' }, 40, 172)).toEqual({
            title: 'Easy 40 min',
            notes: 'Softened by your coach from 4×4 min. 40 min easy (≤ 152 bpm, Z2).',
        })
    })

    it("takes a long finish's steady part, with its E range", () => {
        const structure = longStructure(16, 3, outdoor)
        const { notes } = renderSoftened({ kind: 'long_finish', environment: 'outdoor', structure, title: 'Long run 16 km, last 3 km at goal pace' }, 90, 172)
        expect(notes).toMatch(/^Softened by your coach from Long run 16 km, last 3 km at goal pace\. 90 min easy at \d:\d\d–\d:\d\d\/km \(≤ \d+ bpm, Z2\)\.$/)
    })

    it('keeps the treadmill line, and a belt speed when no HR is known', () => {
        const noHr: StructureContext = { ...treadmill, zones: buildZones(50, { max: null, rest: null, lthr: null }) }
        const { notes } = renderSoftened({ kind: 'intervals', environment: 'treadmill', structure: qualityStructure('intervals_4x4', noHr), title: '4×4 min' }, 40, null)
        expect(notes).toMatch(/^Softened by your coach from 4×4 min\. Treadmill, 1% incline\. 40 min easy at \d+\.\d km\/h\.$/)
    })

    it('stays within the title and notes limits', () => {
        const { title, notes } = renderSoftened({ kind: 'tempo', environment: 'outdoor', structure: specOutdoor, title: 'x'.repeat(500) }, 45, 172)
        expect(title.length).toBeLessThanOrEqual(TITLE_MAX)
        expect(notes.length).toBeLessThanOrEqual(NOTES_MAX)
    })
})
