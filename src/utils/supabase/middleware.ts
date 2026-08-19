import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function updateSession(request: NextRequest) {
    let supabaseResponse = NextResponse.next({
        request,
    })

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        {
            cookies: {
                getAll() {
                    return request.cookies.getAll()
                },
                setAll(cookiesToSet) {
                    cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
                    supabaseResponse = NextResponse.next({
                        request,
                    })
                    cookiesToSet.forEach(({ name, value, options }) =>
                        supabaseResponse.cookies.set(name, value, options)
                    )
                },
            },
        }
    )

    const {
        data: { user },
    } = await supabase.auth.getUser()

    const isAuthRoute = request.nextUrl.pathname.startsWith('/login') || request.nextUrl.pathname.startsWith('/signup')

    if (!user && !isAuthRoute && request.nextUrl.pathname !== '/') {
        // no user, redirect to login unless on auth route or landing page
        const url = request.nextUrl.clone()
        url.pathname = '/login'
        return { response: NextResponse.redirect(url), user, supabase }
    }

    if (user && isAuthRoute) {
        // user is already logged in, redirect them to dashboard (/log or /history) if they try to access login/signup
        const url = request.nextUrl.clone()
        url.pathname = '/log'
        return { response: NextResponse.redirect(url), user, supabase }
    }

    return { response: supabaseResponse, user, supabase }
}
