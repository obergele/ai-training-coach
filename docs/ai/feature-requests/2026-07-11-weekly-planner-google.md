# Feature: [Google Calendar for Weekly Planner]

## Goal
Add Google Calendar integration to Weekly Planner.

## User problem
Automating scheduling straight to Google Calendar from Weekly Planner page.

## Desired behavior
User can add the weekly plan straight to their Google Calendar after approving the plan. The Planner should consider open slots, meaning it should make sure it doesn't plan anything simultaneously as some other event in the calendar (excluding whole day/multi-day events). 

## Acceptance criteria
- [ ] Run planner and check if something is colliding with an existing event.
- [ ] Have a timeframe that user can change e.g. 9am to 10pm.
- [ ] Succesfully add events to Google Calendar when user approves the plan

## Main user flow
1. User sets timeframe (keep old one as basis)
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
New timeframe setting and plan approval on Weekly Planner page.

## Non-functional requirements
- Performance: Scheduling should be fast

## Security/permissions
- Auth: All logged users should see this.
- Data visibility: User should only see their own data

## Out of scope
Do not change other pages or functionalities.