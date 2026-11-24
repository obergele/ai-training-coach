# 1v1 Sports Competition App: UI & Feature Specification

## 1. Overview & Tech Stack
*   **Concept:** A two-person, mobile-first web app to track and compete on weekly workout volume.
*   **Core Metric:** 1 Workout = 1 Point.

## 2. Design System: "Modern Dark Mode"
*   **Aesthetic:** "Typographic Brutalism" — bold fonts, high contrast, minimal graphics.
*   **Backgrounds:** Match current
*   **Accents:** Distinct, high-contrast neon colors for each player (e.g., Electric Cyan vs. Neon Orange).
*   **Typography:** Large, bold, sans-serif fonts. No icons for workout types; use bold uppercase text (e.g., **RUN**, **GYM**).

## 3. App Architecture & Navigation
**Bottom App Bar (Sticky, Global)**
*   **[ ARENA ]**: The main competition hub.

**Top Navigation (Inside Arena)**
*   **Component:** Horizontal segmented control (pill-shaped, dark gray).
*   **Tabs:** `LAST WEEK` | `THIS WEEK` (Default) | `ALL-TIME`.
*   **Interaction:** Tapping or horizontally swiping instantly swaps the view below without a page reload.

## 4. Core Screens

### A. "This Week" (Active Matchup)
*Upon successful logging, the app snaps to this screen to trigger "The Dopamine Hit" animation (score pops, tug-of-war pushes, boxes fill).*
*   **Header:** Current week number and countdown timer to the weekly reset (e.g., "Resets in 2d 14h").
*   **Hero Scoreboard:** Massive side-by-side numbers colored in player accents (e.g., 4 - 3).
*   **Safety Net Tracker:** Minimalist hollow pips tracking the "3 Runs + 1 Gym" tie condition. Fills with color as completed; turns into a glowing locked shield when secured.
*   **Tug-of-War Bar:** A center-aligned horizontal progress bar. Colors push out from the center line to visually indicate who is dominating the week.
*   **Daily Showdown (Columns):** 
    *   *Layout:* Player 1 boxes (Left), Center Spine with days stacked vertically (M, T, W, T, F, S, S), Player 2 boxes (Right).
    *   *Single Workout Box:* Solid neon background, black bold uppercase text (**RUN**).
    *   *Double Workout Box:* Transparent background, thick double border, stacked neon text (**RUN** / **GYM**).
    *   *Ghost Box (The Taunt):* If Player A works out and Player B doesn't, Player B's box gets a slow-pulsing, dim dotted outline.
    *   *Empty Days:* Past and future empty days look identical (faint charcoal borders).

### B. "Last Week" (Frozen Podium)
*A frozen, historical version of the weekly screen.*
*   **Banner of Glory:** Replaces the countdown timer with a bold declaration (e.g., **"PLAYER 1 WINS WEEK 33"** or **"DRAW"**).
*   **Visual Desaturation:** The winner's UI elements stay bright; the loser's colors drop to 50% opacity.
*   **Frozen Tug-of-War:** Locked in its final state with a vertical white line marking the starting center.
*   **Clean UI:** No ghost boxes or pulsing animations.

### C. "All-Time" (Dominance Grid)
*A full-year macro view of the competition.*
*   **Layout:** 12 rows (Months), with 4-5 square boxes per row (Weeks). 52-53 boxes total.
*   **Winner Box:** Solid fill of the winner's neon color with a black week number.
*   **Tie Box:** A perfect 50/50 diagonal split of both players' colors, with a bold black week number (+ subtle shadow for legibility) in the center.
*   **Future Weeks:** Dark charcoal empty boxes.

## 5. Core Game Mechanics

### The Tie Condition (The Safety Net)
*   **Rule:** A player who completes at least **3 Runs and 1 Gym session** in a given week cannot lose that week. If the other player scores more points, with or without a shield of their own, the week is a **TIE**. If both players secure it, the week is a tie regardless of the total point volume. A shielded player who scores more points still wins. *(Revised 2026-10-26. The original rule tied the week only when both players secured it.)* A treadmill run counts as a run: a session in the RUN or TREADMILL category counts toward the 3. *(Revised 2026-11-24. Before, only RUN counted.)*
*   **UI Impact:** Freezes the Tug-of-War bar and updates the header to "Week Tied!".

### Long-Distance Punishments (Non-Monetary)
*Penalties for the weekly loser, designed for remote competitors.*
1.  **Wall of Shame:** Loser's avatar becomes an unflattering photo or clown emoji for the week.
2.  **GPS Art:** Loser must run a route that draws a silly shape or the winner's initials on their Garmin.
3.  **Tedious Tech Tax:** Loser handles all the annoying Next.js/Supabase chores (docs, deployments, merges) for the week.
4.  **The Video Toll:** Loser must send an unedited video doing physical exercise (e.g., 50 burpees) or giving a praise speech before they are allowed to log their first workout of the new week.
5.  **Avatar Hostage:** Loser changes their WhatsApp/Discord profile pic to a photo chosen by the winner.
6.  **Hype Man:** Loser sends a daily enthusiastic voice memo pumping up the winner.

## 6. Push Notifications & Alerts
*Powered by Supabase webhooks when the `workouts` table updates.*
*   **Dynamic Copy:**
    *   *Lead Change:* "Lead Stolen! Player 1 just logged a TENNIS session and took the lead (4 - 3)."
    *   *Tie Secured:* "Shield Activated - Player 2 just finished their 3rd RUN. They have secured the tie."
    *   *Double Day:* "Double Day - Player 1 logged their second session today."
    *   *Standard:* "Workout Logged - The score is now 4 - 5."
*   **Deep Linking:** Tapping the lock screen notification opens the app straight to the "This Week" tab and forces the Dopamine Hit UI animation to play.
*   **In-App Toasts:** Sleek, neon-bordered pill notifications drop from the top of the screen if the app is already open.

## 7. User tiers
*   **Two user tiers**
    *   As this app was primarily created for one person personal use, there needs to be two tiers of users.
    *   Users with access to all app features and pages.
    *   Users with only access to logging and competition pages.

## 8. User data privacy
*   Data privacy needs to be thought about as this app is developing to be a multi-user app now
    *   Users should only be able to access, edit and delete their own data
