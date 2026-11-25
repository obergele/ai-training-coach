'use client'

import { useTransition } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import * as z from 'zod'
import { Button } from '@/components/ui/button'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useRouter } from 'next/navigation'

export type ActivityType = {
    id: string
    name: string
    has_distance: boolean
}

const getFormSchema = (activityTypes: ActivityType[]) => z.object({
    id: z.string().optional(),
    activity_type_id: z.string().min(1, 'Required'),
    date: z.string().min(1, 'Required'),
    time: z.string().optional(),
    duration_minutes: z.union([z.coerce.number().min(1, 'Must be > 0'), z.literal('')]).optional().transform(v => v === '' ? undefined : v),
    distance_km: z.union([z.coerce.number().min(0, 'Must be positive'), z.literal('')]).optional().transform(v => v === '' ? undefined : v),
    aerobic_te: z.union([z.coerce.number().min(0).max(5).step(0.1), z.literal('')]).optional().transform(v => v === '' ? undefined : v),
    anaerobic_te: z.union([z.coerce.number().min(0).max(5).step(0.1), z.literal('')]).optional().transform(v => v === '' ? undefined : v),
    load: z.union([z.coerce.number().min(0, 'Required'), z.literal('')]).optional().transform(v => v === '' ? undefined : v),
}).superRefine((data, ctx) => {
    const activity = activityTypes.find(a => a.id === data.activity_type_id)
    const isSick = activity?.name.toLowerCase() === 'sick'
    
    if (!isSick) {
        if (!data.time) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Required', path: ['time'] })
        }
        if (data.duration_minutes === undefined) {
             ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Must be > 0', path: ['duration_minutes'] })
        }
        if (data.load === undefined) {
             ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Required', path: ['load'] })
        }
    }
})

export type SessionFormData = z.infer<ReturnType<typeof getFormSchema>>

interface ActivityFormProps {
    activityTypes: ActivityType[]
    initialData?: Partial<SessionFormData>
    onSubmitAction: (data: SessionFormData) => Promise<{ error?: string; redirectTo?: string } | void>
}

export function ActivityForm({ activityTypes, initialData, onSubmitAction }: ActivityFormProps) {
    const router = useRouter()
    const [isPending, startTransition] = useTransition()

    const defaultDate = new Date().toISOString().split('T')[0]
    const defaultTime = new Date().toTimeString().substring(0, 5)

    // The zod schema transforms numeric fields (number | '' → number | undefined), so the
    // react-hook-form input type and zodResolver output type don't line up. RHF's three-generic
    // form doesn't propagate cleanly through shadcn's <FormField>, so we keep the form typed to the
    // output and use empty-string placeholders for the numeric inputs. The `any` casts below are an
    // unavoidable react-hook-form + zod transform typing limitation (see AGENTS.md any exception).
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const form = useForm<SessionFormData>({
        resolver: zodResolver(getFormSchema(activityTypes)) as any,
        defaultValues: {
            activity_type_id: initialData?.activity_type_id || '',
            date: initialData?.date || defaultDate,
            time: initialData?.time || defaultTime,
            duration_minutes: initialData?.duration_minutes || '' as any,
            distance_km: initialData?.distance_km ?? '' as any,
            aerobic_te: initialData?.aerobic_te ?? '' as any,
            anaerobic_te: initialData?.anaerobic_te ?? '' as any,
            load: initialData?.load || '' as any,
        },
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */

    // useWatch rather than form.watch(): watch() cannot be memoised, so React
    // Compiler skips this whole component when it is called during render.
    const selectedActivityId = useWatch({ control: form.control, name: 'activity_type_id' })
    const selectedActivity = activityTypes.find(a => a.id === selectedActivityId)
    const isSick = selectedActivity?.name.toLowerCase() === 'sick'

    function onSubmit(values: SessionFormData) {
        startTransition(async () => {
            if (selectedActivity && !selectedActivity.has_distance) {
                values.distance_km = undefined
            }
            if (isSick) {
                values.time = undefined
                values.duration_minutes = undefined
                values.distance_km = undefined
                values.aerobic_te = undefined
                values.anaerobic_te = undefined
                values.load = undefined
            }

            const res = await onSubmitAction(values)
            if (res && res.error) {
                // Just show simple alert for brevity or add a toast
                alert(res.error)
            } else {
                // The edit page's action returns no redirectTo, so it keeps /history.
                router.push(res?.redirectTo ?? '/history')
            }
        })
    }

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
                <FormField
                    control={form.control}
                    name="activity_type_id"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>Activity</FormLabel>
                            <Select onValueChange={field.onChange} defaultValue={field.value}>
                                <FormControl>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select an activity" />
                                    </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                    {activityTypes.map(type => (
                                        <SelectItem key={type.id} value={type.id}>
                                            {type.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <div className={isSick ? "" : "grid grid-cols-2 gap-4"}>
                    <FormField
                        control={form.control}
                        name="date"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>Date</FormLabel>
                                <FormControl>
                                    <Input type="date" {...field} />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    {!isSick && (
                        <FormField
                            control={form.control}
                            name="time"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Time</FormLabel>
                                    <FormControl>
                                        <Input type="time" {...field} />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                    )}
                </div>

                {!isSick && (
                    <>
                        <div className="grid grid-cols-2 gap-4">
                            <FormField
                                control={form.control}
                                name="duration_minutes"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Duration (min)</FormLabel>
                                        <FormControl>
                                            <Input type="number" step="1" inputMode="numeric" {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            {selectedActivity?.has_distance && (
                                <FormField
                                    control={form.control}
                                    name="distance_km"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Distance (km)</FormLabel>
                                            <FormControl>
                                                <Input type="number" step="0.01" inputMode="decimal" {...field} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                            )}
                        </div>

                        <div className="grid grid-cols-2 gap-4 border-t pt-4">
                            <FormField
                                control={form.control}
                                name="aerobic_te"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Aerobic TE (0-5)</FormLabel>
                                        <FormControl>
                                            <Input type="number" step="0.1" max="5.0" min="0.0" inputMode="decimal" {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="anaerobic_te"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Anaerobic TE (0-5)</FormLabel>
                                        <FormControl>
                                            <Input type="number" step="0.1" max="5.0" min="0.0" inputMode="decimal" {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <FormField
                            control={form.control}
                            name="load"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Load</FormLabel>
                                    <FormControl>
                                        <Input type="number" step="1" inputMode="numeric" {...field} />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                    </>
                )}

                <Button type="submit" className="w-full mt-4" disabled={isPending}>
                    {isPending ? 'Saving...' : 'Save Session'}
                </Button>
            </form>
        </Form>
    )
}
