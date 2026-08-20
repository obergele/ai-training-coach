import { createClient } from '@/utils/supabase/server'
import { NextResponse } from 'next/server'
import * as xlsx from 'xlsx'
import fs from 'fs'
import path from 'path'

export async function GET() {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()

        if (!user) {
            return NextResponse.json({ error: 'Please log into the app first to link your activities securely.', status: 401 })
        }

        const filePath = path.join(process.cwd(), 'Activities.xlsx')
        if (!fs.existsSync(filePath)) {
            return NextResponse.json({ error: 'File Activities.xlsx not found in the project root' }, { status: 404 })
        }

        const fileBuffer = fs.readFileSync(filePath)
        const workbook = xlsx.read(fileBuffer, { type: 'buffer' })
        const sheetName = workbook.SheetNames[0]
        // Read the file but enforce raw: false so we get strings. 
        // Excel stores numbers (like 4.1) as numbers and dates as numbers.
        // We ensure raw mode is off so we get pre-formatted strings for dates.
        const data = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { raw: false, dateNF: 'yyyy-mm-dd hh:mm:ss' })

        // Fetch existing activities
        const { data: existingTypes } = await supabase
            .from('activity_types')
            .select('*')
            .eq('user_id', user.id)

        const types = existingTypes ? [...existingTypes] : []

        const sessionsToInsert = []
        const unknownTypes = new Set<string>()

        for (const row of data as Record<string, string>[]) {
            const rawActivity = row['Activity Type']
            const rawDate = row['Date']
            const rawDistance = row['Distance']
            const rawTime = row['Time'] // This is duration in HH:mm:ss
            const rawAerobic = row['Aerobic TE']

            if (!rawActivity || !rawDate || !rawTime) continue;

            // Map the activity name using some simple rules
            let mappedName = rawActivity
            const lowerActivity = rawActivity.toLowerCase()
            if (lowerActivity.includes('treadmill')) mappedName = 'Treadmill'
            else if (lowerActivity.includes('running') || lowerActivity === 'run') mappedName = 'Run'
            else if (lowerActivity.includes('cycling') || lowerActivity === 'bike') mappedName = 'Cycling'
            else if (lowerActivity.includes('swim')) mappedName = 'Swim'
            else if (lowerActivity === 'cross country skate skiing') mappedName = 'Cross-Country Skiing'
            else if (lowerActivity === 'strength training') mappedName = 'Gym'

            // Find or create the activity type
            const activityType = types.find(t => t.name.toLowerCase() === mappedName.toLowerCase())
            if (!activityType) {
                // If it's still not found after our manual mapping, we ignore it per user request
                continue
            }
            const typeId = activityType.id

            // Parse Date and Time of Day
            const [dateStr, timeStr] = String(rawDate).split(' ')
            let date = dateStr

            // Handle potential DD.MM.YYYY or MM/DD/YYYY formats just in case
            if (date.includes('.')) {
                const parts = date.split('.')
                if (parts.length === 3) date = `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`
            } else if (date.includes('/')) {
                const parts = date.split('/')
                if (parts.length === 3) date = `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`
            }

            const timeOfDay = timeStr ? timeStr.substring(0, 5) + ':00' : '12:00:00'

            // Parse Duration from the Time column
            const timeParts = rawTime.split(':')
            let duration_minutes = 0
            if (timeParts.length === 3) {
                duration_minutes = parseInt(timeParts[0]) * 60 + parseInt(timeParts[1]) + Math.round(parseInt(timeParts[2]) / 60)
            } else if (timeParts.length === 2) {
                duration_minutes = parseInt(timeParts[0]) + Math.round(parseInt(timeParts[1]) / 60)
            }

            if (isNaN(duration_minutes) || duration_minutes <= 0) duration_minutes = 30 // fallback

            // Parse Distance (Must be exactly rounded to 2 decimal places per DB constraint)
            let distance_km = null

            // Only parse distance if the activity actually supports it
            if (activityType.has_distance) {
                distance_km = rawDistance ? parseFloat(rawDistance) : null
                if (distance_km !== null && isNaN(distance_km)) distance_km = null

                // Apply the same Excel date bug workaround for distances if they are absurdly large (e.g., > 10000)
                if (distance_km !== null && distance_km > 10000) {
                    const jsDate = new Date((distance_km - 25569) * 86400 * 1000)
                    const month = jsDate.getUTCMonth() + 1
                    const day = jsDate.getUTCDate()
                    distance_km = parseFloat(`${day}.${month}`)
                }

                if (distance_km !== null) {
                    distance_km = Number(distance_km.toFixed(2))
                }
            }

            // Parse TE (Must be exactly rounded to 1 decimal place per DB constraint)
            let aerobic_te = rawAerobic ? parseFloat(rawAerobic) : null
            if (aerobic_te !== null && isNaN(aerobic_te)) aerobic_te = null

            // Excel Date bug workaround: If TE is > 5, it's likely a date serial number (e.g. 46026 instead of 4.1).
            // This happens because "4.1" might have been formatted as a date in Excel.
            // If we divide it by 10,000, we get something close to the desired decimal. We can't reverse the serial date perfectly,
            // but we can extract the correct string if we assume the raw text string parsed into an integer instead of a float.
            // Alternatively, since TE should be 0-5, if we see something huge like 46026, we can just treat it as 0
            // BUT a smarter approach: the raw string in the sample is literally "46026". That means '4.1' was internally saved as 46026 by Excel.
            // Wait, 46026 is Jan 4 2026. This means the user typed "4.1", and Excel autoconverted "4.1" to "January 4" of the current year.
            // Jan 4th -> 4.1 in European format.
            // So if `aerobic_te` is a large number (a date serial), we convert it back to a JS date, get the month and day, and reconstruct the decimal!
            if (aerobic_te !== null && aerobic_te > 5) {
                // Excel dates start from Jan 1, 1900.
                const jsDate = new Date((aerobic_te - 25569) * 86400 * 1000)
                // month is 0-indexed, so Jan = 0, Feb = 1.
                const month = jsDate.getUTCMonth() + 1
                const day = jsDate.getUTCDate()
                // Day = 4, Month = 1 => "4.1"
                aerobic_te = parseFloat(`${day}.${month}`)
            }

            if (aerobic_te !== null) {
                aerobic_te = Number(aerobic_te.toFixed(1))
            }

            // Parse Anaerobic TE (defaults to 0 for Excel imports since it's missing)
            const anaerobic_te = 0

            // Accurate Load Calculation trained on user data points
            const dur = duration_minutes
            const ae = aerobic_te !== null ? aerobic_te : 2.5
            const an = anaerobic_te

            // The previous polynomial overfit and produced negative numbers for long steady-state workouts (e.g. 2+ hrs Tennis).
            // This new exponential model is mathematically strictly positive and accurately mimics 
            // the actual physiology of EPOC accumulation (Load = Duration * weight^Intensity).
            const loadRaw = dur * 0.0889 * Math.exp(0.7902 * ae + 0.0045 * an)

            let load = Math.max(0, Math.round(loadRaw))
            if (isNaN(load)) load = 0

            sessionsToInsert.push({
                user_id: user.id,
                activity_type_id: typeId,
                date: date,
                time: timeOfDay,
                duration_minutes,
                distance_km: distance_km,
                aerobic_te: aerobic_te,
                load
            })
        }

        // Insert in batches of 100 to avoid overloading the Supabase edge function
        for (let i = 0; i < sessionsToInsert.length; i += 100) {
            const batch = sessionsToInsert.slice(i, i + 100)
            const { error: insertError } = await supabase.from('sessions').insert(batch)
            if (insertError) {
                // message only, deliberately. A PostgREST error object carries
                // `details` and `hint`, and on a constraint or check failure
                // both echo the offending row's own values — so logging the
                // whole object writes a user's training data into the server
                // log, and returning it echoes it back in the response body.
                // AGENTS.md multi-user rule 8: nothing that contains user data
                // gets logged. `message` names what failed without quoting the
                // row that failed.
                console.error('Batch insert error:', insertError.message)
                return NextResponse.json({
                    error: `Failed to insert batch: ${insertError.message}`
                }, { status: 400 })
            }
        }

        return NextResponse.json({
            success: true,
            message: `Successfully imported ${sessionsToInsert.length} activities!`
        })

    } catch (e) {
        const error = e instanceof Error ? e : new Error(String(e))
        return NextResponse.json({ error: error.message, stack: error.stack }, { status: 500 })
    }
}
