import { describe, it, expect } from 'vitest'
import { makeYearGrid, makeYearWeek } from '@/test/arena-fixtures'
import { groupWeeksByMonth, weeksInIsoYear } from './year-grid-months'

const TZ = 'Europe/Helsinki'

function allBoxes(rows: ReturnType<typeof groupWeeksByMonth>) {
    return rows.flatMap((row) => row.weeks)
}

describe('weeksInIsoYear', () => {
    it('counts 53 weeks in a long ISO year', () => {
        expect(weeksInIsoYear(2026)).toBe(53)
    })

    it('counts 52 weeks in a normal ISO year', () => {
        expect(weeksInIsoYear(2025)).toBe(52)
    })
})

describe('groupWeeksByMonth', () => {
    it('always returns twelve labelled rows', () => {
        const rows = groupWeeksByMonth(makeYearGrid(), TZ)

        expect(rows).toHaveLength(12)
        expect(rows.map((row) => row.label)).toEqual([
            'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
            'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
        ])
    })

    it('returns twelve empty rows when there is no grid at all', () => {
        const rows = groupWeeksByMonth(null, TZ)

        expect(rows).toHaveLength(12)
        expect(allBoxes(rows)).toHaveLength(0)
    })

    it('lays out every week of a long ISO year', () => {
        expect(allBoxes(groupWeeksByMonth(makeYearGrid({ isoYear: 2026 }), TZ))).toHaveLength(53)
    })

    it('lays out every week of a normal ISO year', () => {
        expect(allBoxes(groupWeeksByMonth(makeYearGrid({ isoYear: 2025 }), TZ))).toHaveLength(52)
    })

    // A week belongs to the month containing its Monday. ISO week 5 of 2026
    // starts Monday 2026-01-26, so it is a January week even though it runs
    // into February.
    it('assigns a straddling week by its Monday', () => {
        const rows = groupWeeksByMonth(makeYearGrid({ isoYear: 2026 }), TZ)

        expect(rows[0].weeks.map((box) => box.isoWeek)).toContain(5)
        expect(rows[1].weeks.map((box) => box.isoWeek)).not.toContain(5)
    })

    // ISO week 1 of 2026 starts Monday 2025-12-29. By the Monday rule it lands
    // in the December row. FR 09 prefers this correctness over prettiness.
    it('puts a December-starting week 1 in the December row', () => {
        const rows = groupWeeksByMonth(makeYearGrid({ isoYear: 2026 }), TZ)

        expect(rows[11].weeks.map((box) => box.isoWeek)).toContain(1)
        expect(rows[0].weeks.map((box) => box.isoWeek)).not.toContain(1)
        expect(rows[0].weeks[0].isoWeek).toBe(2)
    })

    it('never puts more than six boxes in a month row', () => {
        for (const isoYear of [2024, 2025, 2026, 2027, 2028]) {
            for (const row of groupWeeksByMonth(makeYearGrid({ isoYear }), TZ)) {
                expect(row.weeks.length).toBeLessThanOrEqual(6)
            }
        }
    })

    // Weeks the grid does not carry are outside the competition's life —
    // before started_on, or still in the future. Neither is a result.
    it('marks weeks the grid does not carry as out of range', () => {
        const grid = makeYearGrid({
            isoYear: 2026,
            weeks: [makeYearWeek({ isoWeek: 10, p1Points: 4, p2Points: 2, outcome: 'p1' })],
        })
        const boxes = allBoxes(groupWeeksByMonth(grid, TZ))

        expect(boxes.find((box) => box.isoWeek === 10)?.state).toBe('p1')
        expect(boxes.find((box) => box.isoWeek === 11)?.state).toBe('out-of-range')
        expect(boxes.find((box) => box.isoWeek === 9)?.state).toBe('out-of-range')
    })

    it('carries each outcome straight through as the box state', () => {
        const grid = makeYearGrid({
            isoYear: 2026,
            weeks: [
                makeYearWeek({ isoWeek: 10, outcome: 'p1', p1Points: 4, p2Points: 2 }),
                makeYearWeek({ isoWeek: 11, outcome: 'p2', p1Points: 1, p2Points: 3 }),
                makeYearWeek({ isoWeek: 12, outcome: 'draw', p1Points: 2, p2Points: 2 }),
                makeYearWeek({ isoWeek: 13, outcome: 'tie-condition', p1Points: 5, p2Points: 4 }),
                makeYearWeek({ isoWeek: 14, outcome: 'empty' }),
                makeYearWeek({ isoWeek: 15, outcome: 'in-progress', p1Points: 1, p2Points: 0 }),
            ],
        })
        const boxes = allBoxes(groupWeeksByMonth(grid, TZ))
        const stateOf = (isoWeek: number) => boxes.find((box) => box.isoWeek === isoWeek)?.state

        expect(stateOf(10)).toBe('p1')
        expect(stateOf(11)).toBe('p2')
        expect(stateOf(12)).toBe('draw')
        expect(stateOf(13)).toBe('tie-condition')
        expect(stateOf(14)).toBe('empty')
        expect(stateOf(15)).toBe('in-progress')
    })

    it('carries the points through for the accessible label', () => {
        const grid = makeYearGrid({
            isoYear: 2026,
            weeks: [makeYearWeek({ isoWeek: 10, p1Points: 4, p2Points: 2, outcome: 'p1' })],
        })
        const box = allBoxes(groupWeeksByMonth(grid, TZ)).find((each) => each.isoWeek === 10)

        expect(box).toMatchObject({ p1Points: 4, p2Points: 2 })
    })
})
