import { describe, it, expect } from 'vitest'
import {
    afterRaceLong, blockEnd, blockPhase, blockTypeOf, extensionFrom, maintenanceCeilingKm, maintenanceEasy,
    maintenanceLong, nextBlockType,
} from './maintenance'

describe('blocks', () => {
    it('alternates distance → pace → distance, starting with distance', () => {
        expect(nextBlockType(null, 8, 16)).toBe('distance')
        expect(nextBlockType('distance', 10, 16)).toBe('pace')
        expect(nextBlockType('pace', 11, 16)).toBe('distance')
    })

    it('makes every block a pace block once the long run is at its ceiling', () => {
        expect(nextBlockType('pace', 16, 16)).toBe('pace')
        expect(nextBlockType(null, 16, 16)).toBe('pace')
        expect(nextBlockType('pace', 14.5, 14.3)).toBe('pace')
    })

    it('reaches the treadmill ceiling at its half-kilometre floor', () => {
        expect(nextBlockType('pace', 15, 15.34)).toBe('pace')
        expect(nextBlockType(null, 15, 15.34)).toBe('pace')
        expect(nextBlockType('pace', 14.5, 15.34)).toBe('distance')
    })

    it('maps block types to phases and back', () => {
        expect(blockPhase('distance')).toBe('maintenance_distance')
        expect(blockTypeOf('maintenance_pace')).toBe('pace')
        expect(blockTypeOf('build')).toBeNull()
    })

    it('ends a block on its fourth week', () => {
        expect(blockEnd('2026-11-23', '2026-11-23')).toBe('2026-12-14')
        expect(blockEnd('2026-11-23', '2026-12-07')).toBe('2026-12-14')
        expect(blockEnd('2026-11-23', '2026-12-21')).toBe('2027-01-11')
    })
})

describe('progression', () => {
    it('grows the long run by 1 km a week in a distance block, up to 16 km outdoors', () => {
        expect(maintenanceLong('distance', 12, 'outdoor', 16, 15.3)).toBe(13)
        expect(maintenanceLong('distance', 15.5, 'outdoor', 16, 15.3)).toBe(16)
        expect(maintenanceLong('distance', 16, 'outdoor', 16, 15.3)).toBe(16)
    })

    it('stops at 90 minutes on the treadmill', () => {
        const ceiling = maintenanceCeilingKm('treadmill', 15.34)
        expect(ceiling).toBe(15.34)
        expect(maintenanceCeilingKm('outdoor', 15.34)).toBe(16)
        expect(maintenanceLong('distance', 15, 'treadmill', ceiling, 15.34)).toBe(15)
    })

    it('holds the long run in a pace block', () => {
        expect(maintenanceLong('pace', 13, 'outdoor', 16, 15.3)).toBe(13)
        expect(maintenanceLong('pace', 16, 'treadmill', 15.34, 15.34)).toBe(15)
    })

    it('grows the easy run by 0.5 km a week up to 10 km in a distance block, and holds it in a pace block', () => {
        expect(maintenanceEasy('distance', 6)).toBe(6.5)
        expect(maintenanceEasy('distance', 10)).toBe(10)
        expect(maintenanceEasy('pace', 7.5)).toBe(7.5)
    })

    it('starts after a race at 70% of the peak long run', () => {
        expect(afterRaceLong(18)).toBe(12.5)
        expect(afterRaceLong(14)).toBe(9.5)
        expect(afterRaceLong(11)).toBe(7.5)
    })
})

describe('extensionFrom', () => {
    const week = (week_start: string, status: 'planned' | 'completed' | 'missed' = 'planned') => ({ week_start, status })

    it('adds a block when fewer than two weeks of planned workouts remain', () => {
        // Thursday 3 December 2026: this week is the block's last.
        expect(extensionFrom([week('2026-11-23', 'completed'), week('2026-11-30')], '2026-12-03')).toBe('2026-12-07')
    })

    it('waits while two weeks remain', () => {
        expect(extensionFrom([week('2026-11-30'), week('2026-12-07')], '2026-12-03')).toBeNull()
    })

    it('counts only planned workouts from this week on', () => {
        expect(extensionFrom([week('2026-11-30', 'completed'), week('2026-12-07')], '2026-12-03')).toBe('2026-12-14')
    })

    it('starts this week when every workout is in the past', () => {
        expect(extensionFrom([week('2026-11-02', 'missed')], '2026-12-03')).toBe('2026-11-30')
        expect(extensionFrom([], '2026-12-03')).toBe('2026-11-30')
    })
})
