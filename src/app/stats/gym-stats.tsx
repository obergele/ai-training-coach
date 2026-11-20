'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
    loggedExercises,
    mostRecentlyLogged,
    rangeStart,
    repMaxSeries,
    volumeSeries,
    type Bucket,
    type StatLog,
    type Timeframe,
    type VolumeMetric,
} from '@/utils/gym/stats'
import { GymStatsChart } from './gym-stats-chart'
import { SegmentedControl } from '@/components/segmented-control'

type View = 'repmax' | 'volume'

export type StatsExercise = { id: string; name: string }
export type StatsLog = StatLog & { exercise_id: string }

const VIEWS = [
    { value: 'repmax', label: 'Rep max' },
    { value: 'volume', label: 'Volume' },
] as const

const TIMEFRAMES = [
    { value: '1M', label: '1M' },
    { value: '3M', label: '3M' },
    { value: '6M', label: '6M' },
    { value: '1Y', label: '1Y' },
    { value: 'all', label: 'All' },
] as const

const BUCKETS = [
    { value: 'day', label: 'Day' },
    { value: 'week', label: 'Week' },
    { value: 'month', label: 'Month' },
    { value: 'year', label: 'Year' },
] as const

const METRICS = [
    { value: 'reps', label: 'Rep count' },
    { value: 'weight', label: 'Weight' },
    { value: 'volume', label: 'Total volume' },
] as const

const NO_WEIGHTED_SETS = 'No weighted sets in this timeframe.'
const NOTHING_LOGGED = 'Nothing logged in this timeframe.'

/** /stats: one gym chart for one weighted exercise, steered by the filters above it. */
export function GymStats({ exercises, logs }: { exercises: StatsExercise[]; logs: StatsLog[] }) {
    const options = loggedExercises(exercises, logs).sort((a, b) => a.name.localeCompare(b.name, 'en'))
    const [exerciseId, setExerciseId] = useState(() => mostRecentlyLogged(logs) ?? options[0]?.id ?? '')
    const [view, setView] = useState<View>('repmax')
    const [timeframe, setTimeframe] = useState<Timeframe>('3M')
    const [bucket, setBucket] = useState<Bucket>('day')
    const [metric, setMetric] = useState<VolumeMetric>('volume')

    if (options.length === 0) {
        return (
            <Card>
                <CardContent className="py-8 text-center text-sm text-muted-foreground">
                    No weighted gym exercises logged yet.{' '}
                    <Link href="/gym" className="font-medium text-primary underline underline-offset-4">
                        Log one on the Gym page
                    </Link>{' '}
                    and it will show up here.
                </CardContent>
            </Card>
        )
    }

    const exerciseLogs = logs.filter((l) => l.exercise_id === exerciseId)
    const now = new Date()
    // Rep max plots days, so its range snaps to a day; volume snaps to its grouping.
    const start = rangeStart(timeframe, view === 'volume' ? bucket : 'day', now)

    return (
        <div className="space-y-3">
            <Select value={exerciseId} onValueChange={setExerciseId}>
                <SelectTrigger aria-label="Exercise" className="w-full text-base data-[size=default]:h-11">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {options.map((e) => (
                        <SelectItem key={e.id} value={e.id}>
                            {e.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>

            <SegmentedControl label="View" options={VIEWS} value={view} onChange={setView} />
            <SegmentedControl label="Timeframe" options={TIMEFRAMES} value={timeframe} onChange={setTimeframe} />

            {view === 'volume' && (
                <>
                    <SegmentedControl label="Group by" options={BUCKETS} value={bucket} onChange={setBucket} />
                    <SegmentedControl label="Metric" options={METRICS} value={metric} onChange={setMetric} />
                </>
            )}

            <Card>
                <CardContent className="h-72 px-2">
                    {view === 'repmax' ? (
                        <GymStatsChart
                            view="repmax"
                            points={repMaxSeries(exerciseLogs, start)}
                            start={start}
                            now={now}
                            emptyMessage={NO_WEIGHTED_SETS}
                        />
                    ) : (
                        <GymStatsChart
                            view="volume"
                            points={volumeSeries(exerciseLogs, { start, now, bucket, metric })}
                            bucket={bucket}
                            metric={metric}
                            emptyMessage={metric === 'weight' ? NO_WEIGHTED_SETS : NOTHING_LOGGED}
                        />
                    )}
                </CardContent>
            </Card>
        </div>
    )
}
