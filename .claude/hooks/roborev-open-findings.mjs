// SessionStart hook: surface roborev reviews that failed and are still open.
//
// Why this exists. roborev runs as a git post-commit hook feeding its own
// daemon, and Claude Code snapshots hook config at session start — so a session
// that began before roborev's agent hook was registered never hears from it at
// all. During Arena Wave 4 that produced 19 reviews, 7 failing, none of which
// reached the session; a PR was opened describing the branch as fully reviewed
// while seven verdicts sat unresolved.
//
// Why it scopes by repo and not by branch. `roborev fix --list` filters to the
// CURRENT branch, so reviews of commits made on other branches — notably inside
// agent worktrees during a parallel wave — are invisible. Four of Wave 4's
// seven failures were hidden exactly that way. This reports every open failing
// review for this repository and names the branch each one is on.
//
// Two backends, because the fast one is not always available:
//
//   1. `node:sqlite`, read-only, when the runtime has it (Node 22+). Instant,
//      and it carries job ids, which `/roborev-fix` can be pointed at directly.
//   2. Otherwise `roborev export reviews`, twice — once for everything and once
//      with --closed-only — differenced by review_id. ~1.5s with the metadata
//      profile, and it works on any Node.
//
// The CLI is the fallback rather than the primary because `roborev fix --list`
// takes ~15s and `list --json --open` ~7s; only `export` is quick enough to sit
// in front of a session start, and `export` alone cannot tell open from closed.
//
// This is not hypothetical caution. `node:sqlite` needs Node 22+, and this
// machine's `node` moved from v22.23.1 to v20.19.5 across a single VS Code
// restart — the exact runtime roborev's own review of an earlier version of
// this file warned about. A STATIC `import` of node:sqlite is resolved at
// module-link time, before this file's try/catch exists, so on Node 20 it
// aborted with a stack trace and a non-zero exit at every session start: the
// precise failure this hook promises never to cause. Hence the dynamic import.
//
// Always exits 0 and prints nothing on any error: a broken or absent roborev
// install must never delay or block a session.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'

const MAX_LISTED = 10
// viaCli() makes up to THREE sequential calls, so the worst case is 3x this.
// It must stay comfortably under the hook's own timeout in settings.json
// (15s) -- if the harness kills the process first, the graceful-degradation
// path below never runs and the hook blocks a session start, which is the
// one thing it exists to avoid. 3 x 4s = 12s. Measured cost is ~1.5s total.
const CLI_TIMEOUT_MS = 4000

/**
 * Reduce any git remote form to `host/owner/repo`, so the SSH and HTTPS
 * spellings of one repository compare equal. Without this, a clone using
 * `git@github.com:owner/repo.git` would never match the exported
 * `https://github.com/owner/repo.git`, the filter would drop every row, and
 * the hook would silently report nothing -- the same inert failure the CLI
 * backend was added to fix.
 */
function repoKey(value) {
    const raw = String(value ?? '').trim()
    if (!raw) return ''
    const match = raw.match(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)[:/](.+?)(?:\.git)?\/?$/i)
    return match ? `${match[1]}/${match[2]}`.toLowerCase() : raw.toLowerCase()
}

/** Windows paths differ in separator and drive-letter case between sources. */
function normalize(path) {
    return String(path ?? '')
        .replace(/\\/g, '/')
        .replace(/\/+$/, '')
        .toLowerCase()
}

function sessionCwd() {
    try {
        const raw = readFileSync(0, 'utf8')
        if (raw.trim()) return JSON.parse(raw).cwd || process.cwd()
    } catch {
        // No stdin, or not JSON. process.cwd() is already correct.
    }
    return process.cwd()
}

/** Backend 1: read the database directly. Null when node:sqlite is absent. */
async function viaSqlite(cwd) {
    let DatabaseSync
    try {
        ;({ DatabaseSync } = await import('node:sqlite'))
    } catch {
        return null
    }

    const dbPath = join(homedir(), '.roborev', 'reviews.db')
    if (!existsSync(dbPath)) return []

    const db = new DatabaseSync(dbPath, { readOnly: true })
    const here = normalize(cwd)
    const repo = db
        .prepare('SELECT id, root_path FROM repos')
        .all()
        .find((row) => {
            const root = normalize(row.root_path)
            return here === root || here.startsWith(`${root}/`)
        })
    if (!repo) return []

    return db
        .prepare(
            `SELECT j.id AS job, substr(c.sha, 1, 7) AS sha, j.branch AS branch, c.subject AS subject
             FROM reviews r
             JOIN review_jobs j ON j.id = r.job_id
             LEFT JOIN commits c ON c.id = j.commit_id
             WHERE r.verdict_bool = 0 AND r.closed = 0 AND j.repo_id = ?
             ORDER BY j.id`,
        )
        .all(repo.id)
}

function roborevBinary() {
    const name = platform() === 'win32' ? 'roborev.exe' : 'roborev'
    const local = join(homedir(), '.roborev', 'bin', name)
    return existsSync(local) ? local : name
}

/** Backend 2: two exports, differenced. Works on any Node. */
function viaCli(cwd) {
    const bin = roborevBinary()
    const run = (args) =>
        JSON.parse(
            execFileSync(bin, ['export', 'reviews', '--profile', 'metadata', ...args], {
                cwd,
                timeout: CLI_TIMEOUT_MS,
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'ignore'],
                windowsHide: true,
            }),
        ).reviews ?? []

    // `export` has --closed-only but no --open-only, so open is the difference.
    const all = run([])
    const closed = new Set(run(['--closed-only']).map((r) => r.review_id))

    // Scope to this repository by remote URL, falling back to the directory
    // name — the same "repo, not branch" rule the sqlite backend applies.
    let remote = null
    try {
        remote = execFileSync('git', ['remote', 'get-url', 'origin'], {
            cwd,
            timeout: CLI_TIMEOUT_MS,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            windowsHide: true,
        }).trim()
    } catch {
        // No remote, or no git. Fall through to the directory-name match.
    }
    const here = normalize(cwd).split('/').pop()

    // Match on repo identity OR project name. Either alone can miss: the
    // exported `repo` may be a URL in a spelling this clone does not use, and
    // `project` is only a display name. Accepting either keeps a mismatch from
    // silently emptying the list, which would be worse than a stray row.
    const key = repoKey(remote)
    return all
        .filter((r) => String(r.verdict).toLowerCase() === 'fail' && !closed.has(r.review_id))
        .filter((r) => (key && repoKey(r.repo) === key) || normalize(r.project) === here)
        .map((r) => ({
            job: null,
            sha: String(r.commit_sha ?? '').slice(0, 7),
            branch: r.branch,
            subject: '',
        }))
}

async function main() {
    const cwd = sessionCwd()

    let rows = await viaSqlite(cwd)
    if (rows === null) {
        try {
            rows = viaCli(cwd)
        } catch {
            return // roborev absent, daemon down, or too slow. Stay silent.
        }
    }
    if (!rows || rows.length === 0) return

    const listed = rows.slice(0, MAX_LISTED)
    const lines = listed.map((r) => {
        const id = r.job === null ? '' : `job ${r.job}  `
        return `  ${id}${r.sha || '-'}  [${r.branch ?? '-'}]  ${r.subject ?? ''}`.trimEnd()
    })
    if (rows.length > listed.length) lines.push(`  … and ${rows.length - listed.length} more`)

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
    await main()
} catch {
    // Never let a reporting hook interfere with starting a session.
}

process.exit(0)
