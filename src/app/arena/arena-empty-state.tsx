import { Card, CardContent } from '@/components/ui/card'

export function ArenaEmptyState() {
    return (
        <Card data-testid="arena-empty-state">
            <CardContent className="flex flex-col gap-2 p-6 text-center">
                <h2 className="text-lg font-bold uppercase tracking-wide">No Arena yet</h2>
                <p className="text-sm text-muted-foreground">
                    You are not part of a competition. Once a rivalry is set up, your weekly
                    scoreboard shows up here.
                </p>
            </CardContent>
        </Card>
    )
}
