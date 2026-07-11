# Feature: [New scheduling logic for Weekly Planner]

## Goal
Create a more sophisticated scheduling logic for the Weekly Planner.

## User problem
The current scheduling logic only finds first available slot. I want it to find the best slot for each exercise and properly schedule for the upcoming week.

## Desired behavior
The planner checks what is the most common time on the day for that exercise, and tries to schedule it there. It also plans around rest days and doesn't schedule multiple "heavy" exercises on the same day. Check also usual exercise length from history and use that in 30min intervals (30min, 1h, 1.5h, 2h, etc.) If this is too hard to "hard code" as an algorithm, consider having an AI assist via an API.

## Acceptance criteria
- [ ] When running planner, it finds the best timing for each exercise.
- [ ] It checks for history for each exercise for each day.
- [ ] Successfully plans and creates events to Google calendar without conflicts.

## Main user flow
1. User selects if they want the plan to start today or tomorrow.
2. User runs the planner
3. Plan is created and checked that it doesn't conflict with existing events
4. User approves the plan
5. Events are added to the Google Calendar

## Edge cases
- Empty state (no data to display)
- Error state (API failure, network error)
- Auth state (logged in, logged out)
- ...

## Data requirements
Evaluate if new tables are needed.

## UI requirements
New choice between starting plan today or tomorrow.

## Non-functional requirements
- Performance: Scheduling should be fast

## Security/permissions
- Auth: All logged users should see this.
- Data visibility: User should only see their own data

## Out of scope
Do not change other pages or functionalities.