import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'

/**
 * Recharts' ResponsiveContainer sizes the chart from its parent, which jsdom
 * lays out at zero, so the chart draws nothing and logs a warning. Swapped for
 * a fixed size, the real chart renders its SVG.
 *
 *     vi.mock('recharts', async (importOriginal) =>
 *         (await import('@/test/recharts')).withFixedSizeContainer(await importOriginal()))
 */
export function withFixedSizeContainer<T extends object>(recharts: T): T {
    return {
        ...recharts,
        ResponsiveContainer: ({ children }: { children: ReactNode }) =>
            isValidElement(children)
                ? cloneElement(children as ReactElement<{ width?: number; height?: number }>, { width: 400, height: 300 })
                : null,
    }
}
