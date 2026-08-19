// PreToolUse(Bash) guard: refuse `supabase db push` without explicit human approval.
//
// Applying a migration to the production database is irreversible and affects
// live user data, so it is gated behind a marker a human must ask for. See
// AGENTS.md > Supabase Rules > Deploying migrations.
//
// Reads the hook payload on stdin, prints a deny decision on stdout when the
// command would deploy without the marker, and stays silent otherwise.
// Always exits 0: a crash here must never block unrelated Bash commands.

const DEPLOY = /supabase\s+db\s+push/
const MARKER = 'SUPABASE_DEPLOY_APPROVED=1'
// --dry-run writes nothing; it is how the agent shows the human what WOULD
// deploy, so gating it would make the approval workflow impossible.
const DRY_RUN = /--dry-run\b/

// `supabase db reset` defaults to the LOCAL database and is used constantly in
// development, so it stays allowed. But these flags retarget it at the remote,
// where it DROPS EVERYTHING and replays migrations — unrecoverable against
// production. There is no approval marker for this: an agent must never run it.
const RESET = /supabase\s+db\s+reset/
const REMOTE_TARGET = /--linked\b|--db-url\b|--project-ref\b/

const REASON = [
    'BLOCKED: `supabase db push` deploys migrations to the PRODUCTION database.',
    '',
    'This requires explicit human approval. Do not approve it yourself.',
    '',
    'Ask the human to approve, and show them first:',
    '  1. the full SQL of the migration(s) about to be applied',
    '  2. the output of `npx supabase migration list --linked`',
    '  3. the output of `npx supabase db push --dry-run`',
    '',
    'Only once they have said yes, re-run the command with the approval marker:',
    `  ${MARKER} npx supabase db push`,
    '',
    'Adding that marker without the human having agreed is a violation of AGENTS.md.',
].join('\n')

const RESET_REASON = [
    'BLOCKED: this would run `supabase db reset` against a REMOTE database.',
    '',
    '`db reset` DROPS EVERYTHING and replays migrations from scratch. Against the',
    'linked project that means destroying live user data, unrecoverably.',
    '',
    'There is no approval marker for this — an agent must never run it, even if a',
    'human asks. If a production reset is genuinely intended, the human must run it',
    'themselves, outside this session.',
    '',
    'For local development, drop the remote flag: `npx supabase db reset` on its own',
    'targets the local Docker database and is safe.',
].join('\n')

function read(stream) {
    return new Promise((resolve) => {
        let data = ''
        stream.setEncoding('utf8')
        stream.on('data', (chunk) => (data += chunk))
        stream.on('end', () => resolve(data))
        stream.on('error', () => resolve(''))
    })
}

const raw = await read(process.stdin)

let command = ''
try {
    command = JSON.parse(raw)?.tool_input?.command ?? ''
} catch {
    // Unparseable payload: allow, rather than blocking every Bash call.
    process.exit(0)
}

function deny(reason) {
    process.stdout.write(
        JSON.stringify({
            hookSpecificOutput: {
                hookEventName: 'PreToolUse',
                permissionDecision: 'deny',
                permissionDecisionReason: reason,
            },
        }),
    )
    process.exit(0)
}

if (RESET.test(command) && REMOTE_TARGET.test(command)) {
    deny(RESET_REASON)
}

if (DEPLOY.test(command) && !DRY_RUN.test(command) && !command.includes(MARKER)) {
    deny(REASON)
}

process.exit(0)
