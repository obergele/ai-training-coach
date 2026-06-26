# Feature: [Weekly Planner]

## Goal
Create a new page where user can schedule training for next 7 days.

## User problem
Automating planning on what training should be done when.

## Desired behavior
User can add desired training efforts (running, tennis, gym) to a list and how many of those they want to achieve in the next seven days. Then user can click schedule and the program will automatically plan optimal training schedule for next 7 days based on history.

## Acceptance criteria
- [ ] Adding training efforts work
- [ ] Scheduling training efforts for next 7 days work
- [ ] Edge cases of 0 training efforts and over 7 are handled

## Main user flow
1. User adds training efforts to a list
2. User clicks schedule
3. Program displays schedule for next 7 days

## Edge cases
- Empty state (no data to display)
- Error state (API failure, network error)
- Auth state (logged in, logged out)
- ...

## Data requirements
Might need a new table to collect planned training efforts. Evaluate this.

## UI requirements
New page. Evaluate if bottom navigation structure needs to be modified or is there a need to switch to another navigation method.

## Non-functional requirements
- Performance: Scheduling should be fast

## Security/permissions
- Auth: All logged users should see this.
- Data visibility: User should only see their own data
- Input validation: Validate that user doesn't add more than 7 training efforts

## Out of scope
Do not change other pages or functionalities.