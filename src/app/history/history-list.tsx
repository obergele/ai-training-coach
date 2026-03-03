'use client'

import { useEffect, useState } from 'react'
import { getISOWeek, getISOWeekYear, startOfISOWeek, endOfISOWeek, format, parseISO } from 'date-fns'
import Link from 'next/link'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'

type Session = {
    id: string
    date: string
    time: string
    duration_minutes: number
    distance_km?: number | null
    aerobic_te?: number | null
    anaerobic_te?: number | null
    load: number
    activity_type: { name: string }
}

interface GroupedSessions {
    [key: string]: {
        weekRangeStr: string
        isCurrentWeek: boolean
        sessions: Session[]
    }
}

export function HistoryList({ sessions }: { sessions: Session[] }) {
    const [expandedWeeks, setExpandedWeeks] = useState<Record<string, boolean>>({})
    const [isLoaded, setIsLoaded] = useState(false)

    // Grouping logic
    const now = new Date()
    const currentWeekKey = `${getISOWeekYear(now)}-W${getISOWeek(now)}`

    const groups = sessions.reduce((acc, session) => {
        const sessionDate = parseISO(session.date)
        const weekYear = getISOWeekYear(sessionDate)
        const weekNum = getISOWeek(sessionDate)
        const weekNumStr = weekNum.toString().padStart(2, '0')
        const key = `${weekYear}-W${weekNumStr}`

        if (!acc[key]) {
            const start = startOfISOWeek(sessionDate)
            const end = endOfISOWeek(sessionDate)
            acc[key] = {
                weekRangeStr: `${format(start, 'MMM d')} - ${format(end, 'MMM d, yyyy')}`,
                isCurrentWeek: key === currentWeekKey,
                sessions: []
            }
        }
        acc[key].sessions.push(session)
        return acc
    }, {} as GroupedSessions)

    // Sort groups by week descending
    const sortedKeys = Object.keys(groups).sort((a, b) => {
        return b.localeCompare(a)
    })

    // Load from localStorage
    useEffect(() => {
        const saved = localStorage.getItem('expandedWeeks')
        if (saved) {
            setExpandedWeeks(JSON.parse(saved))
        } else {
            // Default: current week open, others closed
            const defaults: Record<string, boolean> = {}
            sortedKeys.forEach(key => {
                defaults[key] = key === currentWeekKey
            })
            setExpandedWeeks(defaults)
        }
        setIsLoaded(true)
    }, [currentWeekKey]) // Note: removed sortedKeys from dependencies to avoid re-triggering

    useEffect(() => {
        if (isLoaded) {
            localStorage.setItem('expandedWeeks', JSON.stringify(expandedWeeks))
        }
    }, [expandedWeeks, isLoaded])

    const toggleWeek = (key: string) => {
        setExpandedWeeks(prev => ({ ...prev, [key]: !prev[key] }))
    }

    if (!isLoaded) return null // avoid hydration mismatch for localStorage

    if (sessions.length === 0) {
        return <div className="text-center text-muted-foreground mt-8">No sessions logged yet.</div>
    }

    return (
        <div className="space-y-4">
            {sortedKeys.map(key => {
                const group = groups[key]
                const isOpen = expandedWeeks[key] || false

                return (
                    <Collapsible
                        key={key}
                        open={isOpen}
                        onOpenChange={() => toggleWeek(key)}
                        className="border rounded-md bg-card overflow-hidden"
                    >
                        <CollapsibleTrigger className="flex items-center justify-between w-full p-4 hover:bg-muted/50 transition-colors">
                            <div>
                                <h3 className="text-left font-semibold">
                                    {group.isCurrentWeek ? 'This Week' : `Week ${key.split('-W')[1]}`}
                                </h3>
                                <p className="text-xs text-muted-foreground">{group.weekRangeStr}</p>
                            </div>
                            <div className="text-muted-foreground bg-muted p-1 rounded-full">
                                {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </div>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                            <div className="divide-y border-t">
                                {group.sessions.map(session => (
                                    <Link
                                        key={session.id}
                                        href={`/session/${session.id}`}
                                        className="block p-4 hover:bg-muted/30 transition-colors flex justify-between items-center"
                                    >
                                        <div>
                                            <div className="font-medium">{session.activity_type?.name || 'Unknown'}</div>
                                            {/* The plan says "History row shows date only" in terms of mobile display constraints */}
                                            <div className="text-sm text-muted-foreground">{format(parseISO(session.date), 'EEE, MMM d')}</div>
                                        </div>
                                        <div className="text-right">
                                            <div className="font-medium text-sm">
                                                {session.duration_minutes} min
                                                {session.distance_km ? ` • ${session.distance_km} km` : ''}
                                            </div>
                                            <div className="text-xs text-muted-foreground">Load: {session.load}</div>
                                        </div>
                                    </Link>
                                ))}
                            </div>
                        </CollapsibleContent>
                    </Collapsible>
                )
            })}
        </div>
    )
}
