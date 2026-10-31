import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronRight, Flame, House, Weight } from 'lucide-react'
import { createClient } from '@/utils/supabase/server'

export const metadata = {
    title: 'Workout | Sports Tracker',
    description: 'Choose a gym session, a bodyweight home workout or the tennis warmup',
}

const options = [
    {
        href: '/gym',
        title: 'Gym',
        description: 'Weights and machines with smart rotation',
        icon: Weight,
        accent: 'text-violet-400 bg-violet-500/15',
    },
    {
        href: '/workout/home',
        title: 'Home Workout',
        description: 'Bodyweight physio exercises — three random picks',
        icon: House,
        accent: 'text-cyan-400 bg-cyan-500/15',
    },
    {
        href: '/warmup',
        title: 'Warmup',
        description: 'Tennis warmup: jump rope, mobility, dynamic and band work',
        icon: Flame,
        accent: 'text-orange-400 bg-orange-500/15',
    },
]

export default async function WorkoutPage() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
        redirect('/login')
    }

    return (
        <div className="mx-auto w-full max-w-md px-4 pt-8 pb-24">
            <h1 className="text-2xl font-bold">💪 Workout</h1>
            <p className="mt-1 text-sm text-muted-foreground">Where are you training today?</p>

            <div className="mt-6 flex flex-col gap-4">
                {options.map(({ href, title, description, icon: Icon, accent }) => (
                    <Link
                        key={href}
                        href={href}
                        className="flex min-h-[5.5rem] items-center gap-4 rounded-xl border bg-card p-4 transition-colors hover:bg-accent/50 active:scale-[0.99]"
                    >
                        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${accent}`}>
                            <Icon className="h-6 w-6" />
                        </span>
                        <span className="flex-1">
                            <span className="block text-base font-semibold">{title}</span>
                            <span className="mt-0.5 block text-sm text-muted-foreground">{description}</span>
                        </span>
                        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
                    </Link>
                ))}
            </div>
        </div>
    )
}
