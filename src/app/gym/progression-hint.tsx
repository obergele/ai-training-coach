import { TrendingUp } from 'lucide-react'
import {
    compareToLast,
    formatComparison,
    formatSuggestion,
    repRangeFor,
    suggestProgression,
} from '@/utils/gym/progression'
import type { GymExercise } from './page'

interface ProgressionHintProps {
    exercise: GymExercise
    /** The card's current Reps field, as typed. */
    reps: string
    /** The card's current kg field, as typed. */
    weightKg: string
}

/**
 * One line under a weighted card's fields: the smallest whole-number set
 * that beats the last session, and a live tag comparing what is typed now
 * with it. Spec §3.4–3.6 and §5. Plyometric, time and never-done cards get
 * nothing.
 */
export function ProgressionHint({ exercise: ex, reps, weightKg }: ProgressionHintProps) {
    if (ex.exercise_type !== 'sets_reps_kg') return null

    const last = { reps: ex.last_reps, weight_kg: ex.last_weight_kg }
    const suggestion = suggestProgression(last, repRangeFor(ex.default_reps, ex.last_reps))
    if (!suggestion) return null

    const comparison = compareToLast(last, reps, weightKg)

    return (
        <div className="gym-progress">
            <span className="gym-progress-hint">
                <TrendingUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {formatSuggestion(suggestion)}
            </span>
            {/* The live region stays mounted so screen readers hear each change. */}
            <span className="gym-tag-slot" aria-live="polite">
                {comparison && (
                    <span className={`gym-tag gym-tag-${comparison.status}`}>
                        {formatComparison(comparison)}
                    </span>
                )}
            </span>
        </div>
    )
}
