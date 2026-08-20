// SessionStart hook: surface roborev reviews that failed and are still open.
//
// Why this exists. roborev runs as a git post-commit hook feeding its own
// daemon, and Claude Code snapshots hook config at session start — so a session
// that began before roborev's agent hook was registered never hears from it at
// all. During Arena Wave 4 that produced 19 reviews, 7 failing, none of which
// reached the session; a PR was opened describing the branch as fully reviewed
// while seven verdicts sat unresolved.
//
// Why it reads SQLite instead of shelling out. `roborev fix --list` takes ~15s
// on this machine, which is far too slow to sit in front of every session
// start. A read-only query answers in milliseconds.
//
// Why it scopes by repo and not by branch. `roborev fix --list` filters to the
// CURRENT branch, so reviews of commits made on other branches — notably inside
// agent worktrees during a parallel wave — are invisible. Four of Wave 4's
// seven failures were hidden exactly that way. This reports every open failing
// review for this repository and names the branch each one is on.
//
// Always exits 0 and prints nothing on any error: a broken or absent roborev
// install must never delay or block a session.
//
// `node:sqlite` is imported dynamically, inside a try, on purpose. It only
// exists on Node 22+, and a STATIC import is resolved at module-link time —
// before this file's own try/catch can run — so on Node 20 it would abort with
// a stack trace and a non-zero exit at every session start, which is precisely
// the failure this hook promises never to cause. This repo still pins
// `@types/node` to ^20, so that runtime is expected, not hypothetical.

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

let DatabaseSync
try {
    ;({ DatabaseSync } = await import('node:sqlite'))
} catch {
    process.exit(0)
}

const MAX_LISTED = 10

/** Windows paths differ in separator and drive-letter case between sources. */
function normalize(path) {
    return String(path ?? '')
        .replace(/\\/g, '/')
        .replace(/\/+$/, '')
        .toLowerCase()
}

function main() {
    const dbPath = join(homedir(), '.roborev', 'reviews.db')
    if (!existsSync(dbPath)) return

    let cwd = process.cwd()
    try {
        // SessionStart delivers the session's cwd on stdin; fall back to ours.
        const raw = readFileSync(0, 'utf8')
        if (raw.trim()) cwd = JSON.parse(raw).cwd || cwd
    } catch {
        // No stdin, or not JSON. process.cwd() is already correct.
    }

    const db = new DatabaseSync(dbPath, { readOnly: true })
    const here = normalize(cwd)

    const repo = db
        .prepare('SELECT id, root_path FROM repos')
        .all()
        .find((row) => {
            const root = normalize(row.root_path)
            return here === root || here.startsWith(`${root}/`)
        })
    if (!repo) return

    const rows = db
        .prepare(
            `SELECT j.id AS job, substr(c.sha, 1, 7) AS sha, j.branch AS branch, c.subject AS subject
             FROM reviews r
             JOIN review_jobs j ON j.id = r.job_id
             LEFT JOIN commits c ON c.id = j.commit_id
             WHERE r.verdict_bool = 0 AND r.closed = 0 AND j.repo_id = ?
             ORDER BY j.id`,
        )
        .all(repo.id)

    if (rows.length === 0) return

    const listed = rows.slice(0, MAX_LISTED)
    const lines = listed.map(
        (r) => `  job ${r.job}  ${r.sha ?? '-'}  [${r.branch ?? '-'}]  ${r.subject ?? ''}`,
    )
    if (rows.length > listed.length) {
        lines.push(`  … and ${rows.length - listed.length} more`)
    }

    const plural = rows.length === 1 ? '' : 's'
    const context = [
        `roborev has ${rows.length} FAILING review${plural} still open in this repository:`,
        '',
        ...lines,
        '',
        'These were not necessarily produced in this session, and roborev cannot',
        'deliver them into a running session on its own. Do not treat the branch as',
        'reviewed until they are resolved.',
        '',
        'The user can run /roborev-fix to address them. Mention this if the work at',
        'hand touches these commits, or before any merge, push, or PR.',
    ].join('\n')

    process.stdout.write(
        JSON.stringify({
            systemMessage: `roborev: ${rows.length} failing review${plural} still open (see context; /roborev-fix to address)`,
            hookSpecificOutput: {
                hookEventName: 'SessionStart',
                additionalContext: context,
            },
        }),
    )
}

try {
    main()
} catch {
    // Never let a reporting hook interfere with starting a session.
}

process.exit(0)
