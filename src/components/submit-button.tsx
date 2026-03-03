'use client'

import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui/button'
import { ReactNode } from 'react'

interface SubmitButtonProps {
    children: ReactNode
    pendingText?: string
    className?: string
}

export function SubmitButton({ children, pendingText = 'Submitting...', className }: SubmitButtonProps) {
    const { pending } = useFormStatus()

    return (
        <Button type="submit" className={className} disabled={pending}>
            {pending ? pendingText : children}
        </Button>
    )
}
