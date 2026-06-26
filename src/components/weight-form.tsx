'use client'

import { useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import * as z from 'zod'
import { format } from 'date-fns'
import { CalendarIcon, Scale } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/components/ui/popover'
import { cn } from '@/lib/utils'

const formSchema = z.object({
    date: z.date(),
    weight_kg: z.number().min(20, "Must be at least 20kg").max(300, "Too high"),
    muscle_mass_kg: z.number().min(0).max(150, "Too high").optional(),
    body_fat_mass_kg: z.number().min(0).max(100, "Too high").optional(),
})

type WeightFormValues = z.infer<typeof formSchema>

type WeightLogInput = {
    date: string
    weight_kg: number
    muscle_mass_kg?: number | null
    body_fat_mass_kg?: number | null
}

export function WeightForm({ onSubmitAction, defaultValues }: { onSubmitAction: (data: WeightLogInput) => Promise<{ error?: string, success?: boolean }>, defaultValues?: Partial<WeightLogInput> }) {
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [submitError, setSubmitError] = useState<string | null>(null)
    const [submitSuccess, setSubmitSuccess] = useState(false)

    const form = useForm<WeightFormValues>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            date: defaultValues?.date ? new Date(defaultValues.date) : new Date(),
            weight_kg: defaultValues?.weight_kg || undefined,
            muscle_mass_kg: defaultValues?.muscle_mass_kg || undefined,
            body_fat_mass_kg: defaultValues?.body_fat_mass_kg || undefined,
        },
    })

    async function onSubmit(values: z.infer<typeof formSchema>) {
        setIsSubmitting(true)
        setSubmitError(null)
        setSubmitSuccess(false)

        // Format date specifically for Supabase standard DATE column
        const formattedDate = format(values.date, 'yyyy-MM-dd')

        const submissionData = {
            date: formattedDate,
            weight_kg: values.weight_kg,
            muscle_mass_kg: values.muscle_mass_kg === undefined ? null : values.muscle_mass_kg,
            body_fat_mass_kg: values.body_fat_mass_kg === undefined ? null : values.body_fat_mass_kg,
        }

        const { error, success } = await onSubmitAction(submissionData)

        setIsSubmitting(false)

        if (error) {
            setSubmitError(error)
        } else if (success) {
            setSubmitSuccess(true)
            form.reset({
                date: new Date(),
                weight_kg: undefined,
                muscle_mass_kg: undefined,
                body_fat_mass_kg: undefined,
            })
            setTimeout(() => setSubmitSuccess(false), 3000)
        }
    }

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6 bg-card p-6 rounded-xl border shadow-sm">

                <div className="flex items-center gap-2 mb-2">
                    <Scale className="w-5 h-5 text-primary" />
                    <h2 className="text-xl font-semibold">Log Weight</h2>
                </div>

                {submitError && (
                    <div className="p-3 bg-destructive/15 text-destructive text-sm rounded-md">
                        {submitError}
                    </div>
                )}

                {submitSuccess && (
                    <div className="p-3 bg-green-500/15 text-green-600 dark:text-green-400 text-sm rounded-md">
                        Weight logged successfully!
                    </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField
                        control={form.control}
                        name="date"
                        render={({ field }) => (
                            <FormItem className="flex flex-col">
                                <FormLabel>Date</FormLabel>
                                <Popover>
                                    <PopoverTrigger asChild>
                                        <FormControl>
                                            <Button
                                                variant={"outline"}
                                                className={cn(
                                                    "w-full pl-3 text-left font-normal",
                                                    !field.value && "text-muted-foreground"
                                                )}
                                            >
                                                {field.value ? (
                                                    format(field.value, "PPP")
                                                ) : (
                                                    <span>Pick a date</span>
                                                )}
                                                <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                                            </Button>
                                        </FormControl>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-auto p-0" align="start">
                                        <Calendar
                                            mode="single"
                                            selected={field.value}
                                            onSelect={field.onChange}
                                            disabled={(date) =>
                                                date > new Date() || date < new Date("1900-01-01")
                                            }
                                            initialFocus
                                        />
                                    </PopoverContent>
                                </Popover>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    <FormField
                        control={form.control}
                        name="weight_kg"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>Weight (kg) *</FormLabel>
                                <FormControl>
                                    <Input
                                        type="number"
                                        step="0.1"
                                        placeholder="95.0"
                                        {...field}
                                        value={field.value ?? ''}
                                        onChange={e => field.onChange(e.target.value === '' ? undefined : Number(e.target.value))}
                                    />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    <FormField
                        control={form.control}
                        name="muscle_mass_kg"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>Muscle Mass (kg) <span className="text-muted-foreground text-xs font-normal">(optional)</span></FormLabel>
                                <FormControl>
                                    <Input
                                        type="number"
                                        step="0.1"
                                        placeholder="42.5"
                                        {...field}
                                        value={field.value ?? ''}
                                        onChange={e => field.onChange(e.target.value === '' ? undefined : Number(e.target.value))}
                                    />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    <FormField
                        control={form.control}
                        name="body_fat_mass_kg"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>Body Fat Mass (kg) <span className="text-muted-foreground text-xs font-normal">(optional)</span></FormLabel>
                                <FormControl>
                                    <Input
                                        type="number"
                                        step="0.1"
                                        placeholder="18.2"
                                        {...field}
                                        value={field.value ?? ''}
                                        onChange={e => field.onChange(e.target.value === '' ? undefined : Number(e.target.value))}
                                    />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />
                </div>

                <Button type="submit" disabled={isSubmitting} className="w-full">
                    {isSubmitting ? 'Saving...' : 'Save Weight'}
                </Button>
            </form>
        </Form>
    )
}
