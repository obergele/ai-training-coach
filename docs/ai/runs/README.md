# Run Log Directory

This directory stores logs from AI agent pipeline runs (feature creation and bug fixing).

## Format

One file per pipeline run. Filename: `YYYY-MM-DD_<type>_<short-description>.md`

Examples:
- `2026-06-22_feature_weekly-goals-chart.md`
- `2026-06-22_bugfix_session-delete-error.md`

## Template

See `docs/ai/pipeline.md` > "Run Logging" section for the full log template.

## Purpose

- Track what the AI agents did, what they changed, and whether the result was approved.
- Provide context for future agents working on related features or bugs.
- Enable post-mortems when something goes wrong.
