import { Card, CardContent } from '@/components/ui/card'

export function ArenaErrorState() {
    return (
        <Card data-testid="arena-error-state">
            <CardContent className="flex flex-col gap-2 p-6 text-center">
                <h2 className="text-lg font-bold uppercase tracking-wide">Arena unavailable</h2>
                <p className="text-sm text-muted-foreground">
                    This week&apos;s scores could not be loaded. Try again in a moment.
                </p>
            </CardContent>
        </Card>
    )
}
