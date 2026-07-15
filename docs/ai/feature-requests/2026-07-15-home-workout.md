# Feature: Home workout page

## Goal
Split the Gym-page into two, Gym and Home Workout (name can be shorter)

## User problem
Creating a new workout page which is only bodyweight and can be done at home.

## Desired behavior
Similar structure to Gym-page (no warmup). The three cards should be always randomized, no based on what has been done lately. Include an option to open note attached to exercise, which includes intrustion on how to do them.

## Acceptance criteria
- [ ] New page where gym and home workout are accessible
- [ ] Randomized exercises when one is marked done
- [ ] Data collection to database

## Main user flow
1. User goes to the new page
2. Selects "Home workout"
3. Three random exercises show up
4. User performes one exercise and marks it done
5. All three exercises are randomized again

## Edge cases
- Empty state (no data to display)
- Error state (API failure, network error)
- Auth state (logged in, logged out)

## Data requirements
Might need new table for bodyweight exercises and logging, or then can integrate to existing tables.

## UI requirements
Mobile first UI. Similar features to Gym-page.

## Out of scope
Don't change other pages or features. Don't alter Gym-page other than how it's accessed. 

## Content
Here are the bodyweight exercises, initial sets and reps and notes for each exercise:
Exercise	Sets & Reps	Physio Notes
1. Slant Board Deep Squat Hold	2 × 60s	Keep chest tall. If your heels lift off the board, you are too deep.
2. 90/90 Rotations + Liftoff	2 × 8 /side	Rotate into the 90/90. Pause. Try to lift the back heel off the floor for 2 seconds. This builds active internal rotation capacity.
3. Wall Slides (Strict)	2 × 10	Crucial: Keep your lower back completely flat against the wall. Do not arch to get your arms higher.
4. Band Pull-Aparts	2 × 15	Squeeze shoulder blades down and back, not up toward your ears.
5. Hip Airplanes	2 × 6 /side	Use a chair for balance. The goal is pelvic rotation around a stable femur, not just waving your leg around.
1. Spanish Squat Hold	3 × 45s	Sit your weight fully back into the band. Your shins must stay perfectly vertical.
2. Slant Board Step-Down	3 × 10-12 /leg	Stand sideways on the slant board (working heel elevated). Lower your opposite heel to the floor slowly.
3. Tibialis Raises	3 × 15-20	Lock your knees straight. If they bend, you are using your quads, not your tibialis.
4. Single-Leg Calf Raise	3 × 12-15 /leg	Do these off the edge of a stair or use your slant board for a deep deficit stretch at the bottom.
5. 90/90 Banded External Rotation	3 × 12	Elevate elbows to shoulder height. Rotate fists backward. Keep your core tight so you don't arch your back.
6. Copenhagen Plank (Short)	2 × 20-30s	Knee on a bench/chair. Keep your hips pushed entirely forward so your body is in a straight line.
7. Side Plank with Reach	2 × 8 /side	Reach deep under your torso to challenge rotational control.
8. Single-Leg Romanian Deadlift Reach   2 x 10 /leg Reach opposite hand toward foot. Keep hips square.