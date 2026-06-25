# Bug Report Template

## Bug title

[Short description of the bug]

## Summary

[One or two sentences explaining the problem.]

## Observed behavior

[What actually happens?]

## Expected behavior

[What should happen instead?]

## Steps to reproduce

1. [Go to...]
2. [Click/input...]
3. [Observe...]

## Environment

* Device/browser: [e.g. Android Chrome, desktop Chrome]
* User role/state: [logged in/out]
* App environment: [local/staging/production]
* Relevant URL/page: [if applicable]

## Frequency

[Always / sometimes / once / unknown]

## Severity

[Low / medium / high / critical]

## Screenshots/logs/errors

[Paste errors, console logs, screenshots, Supabase errors, Vercel logs, etc.]

> **⚠️ Redact sensitive data** before pasting: remove email addresses, user names, auth tokens, API keys, and internal URLs. Replace with placeholders like `[USER_EMAIL]` or `[TOKEN]`.

## Suspected area

[Optional: file, component, database table, API route, auth flow, etc.]

## Regression test expectation

A test should fail before the fix and pass after the fix for:
[Describe the exact behavior the test should prove.]

## Constraints

* Do not refactor unrelated code.
* Prefer the smallest safe fix.
* Do not change intended product behavior beyond this bug.
* If a schema change is needed, flag it — it requires human approval.

## Definition of done

* [ ] Bug is reproduced or clearly explained if not reproducible
* [ ] Regression test added or updated
* [ ] Fix is minimal
* [ ] Tests pass (`npm run test`)
* [ ] Lint passes (`npm run lint`)
* [ ] Build passes (`npm run build`)
* [ ] Reviewer approves
