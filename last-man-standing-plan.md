# Last Man Above A Sunbed Shop + Score Predictor — Project Plan (Draft v18 — build-ready)

Two games, one app, sharing the same weekly fixture pull:
1. **Last Man Standing (LMS)** — each player has one life *per league* (4 lives total: Premier League, Championship, League One, League Two). Pick a winner each week in every league you still have a life in; a wrong/no pick loses that league's life only, not the others. Last player with any life remaining wins overall, then everyone resets across all four leagues.
2. **Score Predictor** — every player predicts the exact score for the same 5 randomly-selected fixtures each week; running points table, ongoing (no reset).

## 1. Weekly cycle

**Game week window redefined: Friday through Monday (inclusive)** — not Friday–Thursday as in earlier drafts. A single scheduled job runs **every Tuesday**, doing both steps together (this combined-job design now works cleanly because the window is short enough not to overlap the next pull — see below):

1. **Settle** the game week that just finished (its window ended **yesterday**, Monday) — pull final results, grade LMS picks (eliminate as needed) and Predictor picks. Use a date check (`window_end` = yesterday, not yet settled) rather than a hardcoded offset, so this self-corrects if a run is ever missed or delayed.
2. **Pull** the next window's fixtures — **next Friday through the Monday after** — across all four English leagues, and randomly select 5 of those fixtures for that week's Score Predictor.

Worked example with real dates:
- Tue 18 Aug: pull GW1 (Fri 21–Mon 24 Aug) — nothing to settle yet, first ever run
- Fri 21 Aug, 12:00: GW1 picks lock
- Games play Fri 21–Mon 24 Aug
- Tue 25 Aug: **settle GW1** (finished Mon 24 Aug) + **pull GW2** (Fri 28–Mon 31 Aug)
- Fri 28 Aug, 12:00: GW2 picks lock
- Tue 1 Sep: settle GW2 + pull GW3 (Fri 4–Mon 7 Sep), and so on

Why this works cleanly now: the window is only 4 days (Fri–Mon), settled the very next day (Tuesday), with a full 3 days of buffer before that same week's Friday-noon deadline for the *next* game week. This avoids the overlap bug the original Fri–Thu design had (where a 6-day window pulled every 7 days meant the next pull landed mid-window, before results existed) — no need for a separate Friday settle job anymore, one Tuesday job handles both steps safely.

**Smaller fixture pool, worth knowing**: the Predictor's "skip the week if fewer than 5 total fixtures" rule (section 2) will likely trigger somewhat more often now, since the pool it draws from is 4 days instead of the old 6 — especially around international breaks.

**Christmas 2026/27 — three rounds instead of two** (added 15 Dec 2026; `src/lib/gameWindows.ts`). The Fri–Mon pattern would have played only two of the three real rounds in the holiday period and missed a full midweek round (Tue 29 / Wed 30 Dec, all four leagues), so the holiday is played as three shorter game weeks. Each still closes picks at 12:00 UK on the **first day of its window**, and each window ends on the day its last game is played so it can be settled the next morning (a player needs the last round's result before picking the next):

| Round | Games | Window | Picks close | Pulled / opened | Settled |
|---|---|---|---|---|---|
| A | Sat 26, Sun 27 Dec | Fri 25 – Sun 27 Dec | Fri 25 Dec 12:00 (Christmas Day) | Tue 22 Dec | Mon 28 Dec morning |
| B | Tue 29, Wed 30 Dec | Tue 29 – Wed 30 Dec | Tue 29 Dec 12:00 | Mon 28 Dec (as A is settled) | Thu 31 Dec morning |
| C | Fri 1 – Sun 3 Jan | Fri 1 – Sun 3 Jan | Fri 1 Jan 12:00 | Thu 31 Dec (as B is settled) | Mon 4 Jan morning |

After C the ordinary pattern resumes (Mon 4 Jan pulls Fri 8 – Mon 11 Jan: no Premier League/Championship games that weekend, so LMS is skipped; Predictor draws from League One, League Two and the 32-tie FA Cup third round). Checked against the fixture list: first kick-offs are 12:30 (26 Dec), 18:00 (29 Dec, nearly all 19:45) and 12:30 (1 Jan), all after the deadlines; the Premier League midweek round of Tue 5 – Thu 7 Jan is still not played in the game.

**Rules the job now follows** (`runWeeklySettleAndPull`): settle whatever has finished; then open the next window — the first whose picks haven't closed yet (`nextWindowToPull`) — **but only if no other week is still open**. This keeps exactly one open week at a time (so a round's picks screen can't be replaced before its deadline) and means the job can safely run on any day: on an ordinary Monday or Thursday it does nothing. It is tested to give exactly the same windows as the old Friday-only rule for every ordinary Tuesday. LMS pot growth is per game week (4 points each), so the two extra rounds add 8 points to a run's pot. Calendar and sequencing are tested in `t_windows`-style checks and a full rehearsal of the holiday on a disposable run with real fixture data (see the 15 Dec 2026 work); to change the holiday windows, edit `HOLIDAY_WINDOWS` / `HOLIDAY_RANGE` in `src/lib/gameWindows.ts`.

- **Pick deadline**: midday UK time on the window's first day — normally the Friday (fixed cutoff, not tied to individual kickoff times) — covers both LMS and Predictor picks for that window
- Leagues: **Premier League, Championship, League One, League Two**

## 2. Postponed fixtures & thin weeks

- **Postponed/delayed fixture, no score by settlement time**:
  - LMS: if a player's pick in a given league has no result, they lose their life **in that league only** — same as a wrong pick, postponements aren't forgiven. Their lives in other leagues are unaffected.
  - Predictor: that fixture scores 0 points; doesn't affect their other 4 picks
- **Thin weeks (international breaks, cup weeks) — the two games are handled differently**:
  - **LMS only runs if every league that anyone still has a life in has fixtures that week.** If even one such league has no games (an international break, cup weekend, etc.), LMS is skipped for the whole week: nobody picks, nobody is scored, nobody loses a life, and everyone's leagues stay exactly as they are. A league that *nobody* is alive in any more doesn't count either way — so as leagues get knocked out over a run, fewer leagues need to be playing for LMS to run. The week still counts as having passed (it adds to the points pot, section 6a) and the **Score Predictor still runs as normal** off whatever fixtures there are. This is stored as `game_weeks.lms_skipped`, worked out when the Tuesday job pulls the week — after the previous week has settled, so it uses up-to-date lives — and re-checked on every re-run, so a retried pull that fills in a missing league corrects it. It is deliberately separate from `status = skipped`, which hides the whole week including the Predictor and is only used when *zero* leagues have any fixtures.
  - **When LMS does run**, every league someone is alive in has fixtures, so a player who still has a life in a league picks in it. (There is no longer any rule that eliminates a player for having nothing to pick — earlier drafts had one, and it was removed.)
  - **Predictor**: skip the week only if there are fewer than 5 fixtures in total across all four leagues combined (not enough to fill the 5 random picks).

## 3. App flow

1. **Choose player** — select from the seeded player list (see below); no self-serve signup, no in-app creation screen needed
2. **Branch — "Make picks" or "View leaderboard"**:
   - Button label/behaviour depends on the current game week's `status`:
     - **`open`** (before Friday 12:00 deadline): button reads **"Make picks"** — full editable flow, as below
     - **`locked`** (Friday 12:00 → the following Tuesday's settle+pull job): button reads **"View my picks"** — same screens, but read-only: shows exactly what the player already submitted (their LMS team per league, their Predictor scores), no inputs, no submit action. This gives players visibility into their own picks right up until the fixtures get replaced by the next pull, rather than losing access the moment the deadline passes.
   - **View leaderboard** is always available, regardless of pick-window state.
   - **See everyone's picks** — a third button, shown only while the current game week is past its Friday 12:00 deadline (so from Friday until Tuesday's job closes the week and the next one opens; the "current game week" then moves on and the button disappears). Opens `/picks`: every player's LMS pick per league ("Out" if that league's life is gone, "No pick" if alive but nothing picked) and a card per Predictor fixture listing everyone's scoreline. The page itself redirects to the menu before the deadline, so picks can't be seen early by guessing the URL.
3. **Last Man Standing pick** *(reached via "Make picks" or "View my picks")* — only shows leagues where the player still has a life remaining; a league the player's already lost their life in disappears from this screen entirely (not just greyed — they're done with it for this run). Within each shown league, one pick required if it has fixtures that week; click a team name to pick them as winner; teams the player has already used *in that league* this run are greyed out and unclickable; clicking "Next" submits all of that week's picks together, then continues to step 4. In read-only mode, the player's own pick(s) are shown highlighted with no other interaction available.
   - On a week where LMS is skipped (section 2) this screen just says so and links on to the Predictor; the pick API also rejects picks that week
   - Skipped entirely for players with zero lives left in any league — they go straight to step 4 (redirected past the LMS screen rather than shown a disabled version of it; confirmed as the intended behaviour)
4. **Score Predictor** *(reached via "Make picks" or "View my picks", after step 3)* — the same 5 randomly-selected fixtures for every player; enter a predicted score for each; clicking "Next" submits and returns to the branch/leaderboard. In read-only mode, shows the player's already-submitted scores with no inputs. Stays fully playable for eliminated players — no elimination check on this path.
5. **Leaderboard** — reachable directly from step 2, or automatically after finishing picks in steps 3-4. Three panels:
   - LMS: current run status — each player's per-league life status (alive/dead per league, not a single lives count), past run winners
   - Predictor: season-long points table (1 pt correct result, 3 pts exact score — total, not stacked)
   - LMS Points (season): running total of each player's points-pot payouts across every finished run (section 6a)
   - **Vital Statistics** (added 28 Dec 2026): the Results screen has a **Results | Vital Statistics** switch at the top (two buttons; the second view is `/results?view=stats`, so it can be linked to). Vital Statistics shows (a) for the season, how many Predictor games came from each competition (count, % and a bar; the four leagues and the FA Cup, hiding any with no games yet); (b) for each player, the percentage of their own Predictor points that came from each competition (players with no points show a dash). No explanatory text. Completed (settled) weeks only, so it agrees with the Predictor table; bonus-game points count as scored (double). The sums are in `src/lib/vitalStats.ts` (largest-remainder rounding so a column adds to exactly 100%); the view is `src/app/results/VitalStatsPanel.tsx` and the switch `ViewToggle.tsx`.

   **Ticker and crown** (site-wide vidiprinter strip, and the home screen): during the *first week of a run* the ticker announces the previous run's winner(s) (e.g. "TOM WINS RUN 1!") and says nothing about eliminations. In later weeks it shows the most recently settled week's news — players fully eliminated first ("KEV ELIMINATED"), then league lives lost by players still in ("GOODS OUT OF LEAGUE ONE"), or "NOBODY LOST A LIFE LAST WEEK". The reigning champion(s) — the last finished run's winner(s) — get a crown next to their name on the "Choose your player" screen until the next run finishes.

## 4. Seed data
Players (seeded directly into the DB, no admin UI needed for this):
`Tom, Goods, Kev, Rich, Ed, Gary, Martin`

Each player has a passcode (plaintext distributed by whoever runs the pool, hashed at rest) entered after picking their name on screen 1 — a lightweight gate, not real authentication. See section 8.

## 5. Data model (draft v7)

```
players
  id, name, created_at, passcode_hash (nullable)  -- seeded, seven rows to start

leagues
  id, name                                        -- Premier League, Championship, League One, League Two

runs                                              -- Last Man Standing runs only
  id, run_number, started_at, ended_at
  winners: many-to-many with players               -- usually one, joint on a shared final-week elimination (section 6)

run_entries                                        -- one row per player per run — tracks whether they're FULLY out
  id, run_id, player_id, eliminated, eliminated_at_week_id (nullable),
  lms_points_awarded (nullable)                     -- null until the run ends, then this player's payout (section 6a)
  -- `eliminated` mirrors "all four of this player's player_league_lives rows are alive=false" —
  -- kept as its own column so run-ending/payout logic doesn't need to re-derive it every time.

player_league_lives                               -- one row per player per league per run — the actual per-league life
  id, run_id, player_id, league_id, alive (bool, default true), lost_at_week_id (nullable)
  -- a wrong/missing/postponed pick in that league sets alive=false, removing that league
  -- from the player's pick screen for the rest of the run (section 6)
  -- lost_at_week_id records which game week it was lost in — the ticker reads it (section 3)

game_weeks
  id, run_id, week_number, window_start (Fri), window_end (Mon),
  pick_deadline (Fri 12:00 UK), status (open | locked | settled | skipped),
  lms_skipped (bool, default false)                 -- a league someone is still alive in has no games: no LMS this week, Predictor still on (section 2)
  report_sent_at (nullable)                         -- set once the Friday deadline report email goes out (section 6b)

fixtures
  id, game_week_id, league_id, home_team, away_team, kickoff_time,
  result (pending | home | away | draw | postponed), home_score, away_score,
  external_id (API fixture id)

predictor_fixtures
  id, game_week_id, fixture_id                    -- the 5 chosen fixtures for that week, same for everyone

lms_picks
  id, player_id, game_week_id, league_id, fixture_id, team_picked, correct (nullable)
  -- one row per player per league per game week (not one row per player per week)

predictor_picks
  id, player_id, predictor_fixture_id,
  predicted_home_score, predicted_away_score, points_awarded (nullable)
```

Team lock (section 6) is derived live from `lms_picks` history filtered by league — every team a player has picked in a given league this run, regardless of whether that pick survived, is unavailable again in that league. No separate table needed for this (an earlier `used_teams` table existed only on paper and was never actually used by the app — removed).

## 6. Last Man Standing — survival rule (per-league lives)
Each player has **one life per league** (4 total), tracked independently:

- Each week, a player picks a winner in every league they still have a life in (that has fixtures that week — see thin-week handling in section 2)
- A correct pick keeps that league's life; a wrong, missing, or postponed-with-no-result pick **loses that life for that league only**
- Losing a league's life removes that league from the player's pick screen for the rest of the run — they keep playing whichever other leagues they're still alive in
- Different players will naturally end up "active" in different combinations of leagues over time, since eliminations happen independently per league per player
- **Running out of teams**: if every team playing in a league this week is one the player has already used in that league this run, they have nothing they can pick there, so they lose that league's life like any other missing pick. There is deliberately **no extra-life purchase** in this game (that mechanic, paid for with tokens, exists only in the separate LASTMAN2 game) — this was considered and the decision was to leave it as a plain loss. If that leaves a player with nothing pickable in any league, the pick screen says so and just links on to the Score Predictor rather than dead-ending on an error.
- A player is **fully out of the run** once they've lost all 4 lives
- **Winning/reset**: the run ends when only one player has any life remaining (in any league); that player is logged as the run's winner, and then **all four leagues reset together** for everyone — every player starts the new run with all 4 lives restored and used-team locks cleared

## 6a. LMS points pot
A separate scoring layer on top of the survival rule above — doesn't change who gets eliminated or how, just adds a points payout once a run finishes.

Each run has its own pot, starting at 4 points and growing by 4 for every game week that passes (settled or skipped — a thin week with no fixtures still adds its 4 points). The pot resets to 0 when a new run starts.

When the run ends, the final pot is split 60% / 25% / 15% among whoever survived longest / 2nd-longest / 3rd-longest. "Survived longest" is ranked by `run_entries.eliminated_at_week_id` — the winner(s) rank highest, then whoever was most recently fully eliminated (all 4 leagues gone), and so on. A player who's lost 3 of their 4 lives but isn't fully out yet still only counts once they're actually fully eliminated — there's no partial credit for how many leagues they'd already lost.

**Ties**: players tied for a rank (i.e. fully eliminated in the same week, or joint run winners) absorb as many consecutive payout tiers as there are people tied, pool those percentages, and split the pooled amount evenly — e.g. two joint winners split 60%+25%=85% between them (42.5% each), and whoever's next takes the remaining 15% as "3rd" (there's no "2nd"). Same logic applies further down: two players tied for 2nd/3rd split 25%+15%=40% between them, while a lone winner still keeps 60% outright.

Players who don't place in the top 3 (or the equivalent tied group) get 0 from this run. Screen 5 shows a season-long "LMS Points" table — a running total of each player's payouts added up across every run that's finished so far, alongside (not replacing) the current run's per-league status panel.

## 6b. Friday deadline report (email)
Once picks lock (Friday 12:00 UK), send a report email showing everyone's picks for that game week — nominally 5 minutes later (12:05 UK), though see the reliability note below on why it isn't always that prompt in practice.

- **Recipient**: hardcoded to `whitfield.tom@gmail.com` for now, via the `REPORT_RECIPIENT_EMAIL` env var — a single config value, not scattered through the code, so it's a one-line change to support multiple recipients later.
- **Sender service**: **Resend**, via a plain HTTP call (`src/lib/email.ts`) — no SDK dependency. Sends from Resend's shared sandbox address (`onboarding@resend.dev`, configurable via `EMAIL_FROM`) unless a verified custom domain is set up later.
- **Content/format**: HTML tables (`src/lib/report.ts`) — renders properly in the email client, and pastes into Excel/Sheets/Word as columns when copied. Minimal styling: borders and a header row only, no colours/branding. Two separate tables:
  - **Last Man Standing**: fixed column order — Player, Premier League, Championship, League One, League Two — one row per player, showing their picked team per league (blank/dash if that league had no fixtures that week, if the player didn't submit, or if they'd already lost that league's life)
  - **Score Predictor**: Player, then one column per that week's 5 fixtures, one row per player, showing their predicted score
- **Timezone handling (built)**: rather than re-deriving UK local time at send time, this leans on `pickDeadline` already being computed DST-safely when the game week is created (`ukNoonUtc()` in `weeklyJob.ts`, which asks `Intl.DateTimeFormat` for the actual `Europe/London` wall-clock hour). `.github/workflows/friday-report.yml` fires the job at both `12:05 UTC` (GMT) and `11:05 UTC` (BST), so one of the two always lines up with the real deadline.
- **Reliability (built, revised after two live failures)**: the `/api/cron/friday-report` endpoint originally only matched a game week whose `pickDeadline` fell within a recent window (20 minutes, then widened to 50). Both attempts failed in practice — live runs showed GitHub Actions firing this workflow anywhere from ~30 minutes to ~10 hours late, and some weeks not firing at all until hours after the deadline. Rather than chase an ever-larger window (risky past ~60 minutes, since that's the gap to the *other* DST trigger — too wide risks matching the wrong week), the endpoint now has **no time window at all**: it just finds the most recent game week whose deadline has passed and whose report hasn't been sent (`reportSentAt IS NULL`), with no upper bound on lateness. `reportSentAt` (section 5) is what makes this safe — first call to find an unreported due week sends it and marks it sent; every subsequent call that day is a no-op. The workflow fires six times spread across Friday afternoon/evening (11:05, 12:05, 14:05, 17:05, 20:05, 23:05 UTC) purely to give a dropped or badly-delayed morning trigger more chances to be caught the same day — each is safe to fire regardless of whether an earlier one already succeeded.

## 6c. Win To Stay In
A title belt shown on the results leaderboard, current holder Kev (set 28 Sep 2026). It isn't tied to any in-app rule — there's no automatic condition that changes it. Whoever's running the pool tells Claude Code who the new holder is whenever it changes in real life, and that's applied directly to the database (`WinToStayIn`, a single-row table). No admin UI, matching section 8.

## 6d. Friday reminder notifications (added 9 Dec 2026)
Real phone notifications (web push), opt-in per device from a "Friday reminders" panel on the menu screen (`NotificationSettings` / `NotificationView`).

- **What it sends:** one notification at 8am UK time on deadline day (a Friday, or Tue 29 Dec for Christmas round B) — "Picks close at 12pm today. You still need to make [your Last Man Standing picks / your Predictor scores]" — only to players who have something left to do (LMS skipped, eliminated, or no pickable team left in a league are all taken into account; see `pickStatuses` in `src/lib/fridayReminder.ts`). Players who are done get nothing. Tapping it opens `/menu`.
- **Timing / once only:** `/api/cron/friday-reminder` is triggered several times on Friday morning (the Railway cron service, see 6e; `.github/workflows/friday-reminder.yml` as a backup). `reminderDecision()` (`src/lib/reminder.ts`) sends at the first trigger at or after 8am *UK* time (so 07:00Z in summer, 08:00Z in winter), never within 30 minutes of the deadline, and the week is claimed atomically via `GameWeek.reminderSentAt` so two triggers can't both send. If every send fails (e.g. wrong keys) the claim is released so a later trigger retries.
- **Devices:** `PushSubscription` rows (endpoint + keys), one per phone/browser; deleted when the push service says the address is gone (404/410) or after 5 consecutive failures, and when the player turns reminders off. Re-saving the same device re-points it at whoever is signed in.
- **Setup needed in Railway:** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (the public site URL — it is sent to push services inside the signed request, so it is deliberately not a personal email). The browser fetches the public key from `/api/push/key` at runtime, so nothing is baked into the build.
- **Android / desktop:** works straight from the browser after the player taps Allow. **iPhone:** Apple only allows web push for sites added to the Home Screen (iOS 16.4+), so in a Safari tab the panel shows the Add to Home Screen steps instead of the button (`manifest.ts`, icons in `public/`, `public/sw.js`). A Home Screen app has its own cookie jar, so iPhone players choose their name and passcode again inside it (the sign-in cookie lasts 30 days).
- **"Send me a test"** button (`/api/push/test`) sends a notification to the player's own devices, so it can be checked before Friday.
- **Not covered by automated tests:** actual delivery to a real phone (needs a device); everything up to the encrypted, signed request, and the job's selection/claim/cleanup logic, is tested.

## 6e. Scheduled jobs — one Railway cron service (set up 9 Dec 2026)
GitHub Actions scheduled runs for this repo are unreliable (often hours late, sometimes dropped), so the jobs are triggered by a single **Railway cron service** that runs a Node script. Railway's "config as code" (`railway.json`) is deprecated and no longer available to new services, so the service is configured **by hand in the Railway dashboard** (the earlier `railway.*.json` files were removed because nothing reads them).

- **Service:** a second service from this same GitHub repo (it builds the repo but never serves anything).
- **Settings → Cron Schedule:** `5 6-20 * * *` (UTC: five past every hour from 06:00 to 20:00, every day; changed from Tue/Thu/Fri/Sat on 15 Dec 2026 because picks no longer always close on a Friday).
- **Settings → Deploy → Custom Start Command:** `node scripts/trigger-cron.mjs auto`. **Restart Policy:** Never.
- **Variables:** `APP_URL` (the live site address) and `CRON_SECRET` (same as the web service).
- **What each hourly run does** (`scripts/cron-schedule.mjs`, by UK day and hour): Mon/Tue/Thu at 07, 12, 17 → `settle-and-pull` (Tuesday is the usual day; Monday and Thursday settle the Christmas rounds that end on a Sunday and a Wednesday); every run, every day → `friday-reminder` and `friday-report` (each decides for itself whether a deadline is today or has just passed); 08, 10 and 17 every day → `check-postponed`. Every endpoint is idempotent and guards its own timing server-side (reminder: first run at/after 8am UK and not within 30 min of the deadline; report: only once the deadline has passed; etc.), so an extra or late run is harmless.
- **Exit status:** the script runs every due job even if one fails, and exits non-zero if any failed so Railway shows the run as failed. Test without calling anything: `node scripts/trigger-cron.mjs auto --dry-run --at=2026-12-11T08:05:00Z`.
- **Backups:** the GitHub Actions workflows (`weekly-settle.yml` also has Monday and Thursday triggers for the Christmas rounds) (`weekly-settle.yml`, `friday-report.yml`, `check-postponed.yml`, `friday-reminder.yml`) are still in place and also call the same endpoints.
- The older Railway service named **curl** (a `curlimages/curl` container posting to the friday-report endpoint) was found failing on 4 Dec and the Friday reports were going out ~7h late via GitHub's catch-up run; the dispatcher replaces it.

## 7. Scoring — Score Predictor
- 1 point: correct result (home win / away win / draw) but wrong scoreline
- 3 points: exact scoreline (total — not stacked on top of the 1)
- 0 points: postponed fixture with no result
- Running total across all game weeks, no reset (separate from LMS run resets)
- **Postponed fixture already known at pull time**: `replacePostponedPredictorFixtures()` (`src/lib/predictorFixtures.ts`), run as part of the Tuesday job right after that week's 5 Predictor fixtures are selected, swaps any of them already showing as postponed for a fresh unselected pending fixture from the same week, clearing any picks already made against it. Deliberately only runs with the Tuesday job, not a separate mid-week check — a fixture that gets postponed *later* in the week (after Tuesday's pull) isn't caught until the following Tuesday, and scores 0 for everyone as above. This was found live: TheSportsDB reports a postponement as status `"PST"`, which an earlier version of the pull code didn't recognize at all (see section 11) — fixtures just stayed `pending` forever, postponed or not.
- **Pre-deadline postponement check** (added 17 Nov 2026): in week 9 three of the five Predictor games were postponed *after* the Tuesday pull and so scored 0 for everyone — the pull only sees what is known on Tuesday. `checkPostponementsBeforeDeadline()` (`src/lib/predictorFixtures.ts`, endpoint `/api/cron/check-postponed`) re-reads the open week's fixtures from the API (a postponed game has `strStatus: "PST"`; the separate `strPostponed` field says "no" even then and must not be used) and runs the same swap as above, clearing picks on any replaced game so players re-enter it. Run Thursday evening and Friday morning by the Railway cron service (see 6e), with `.github/workflows/check-postponed.yml` as a backup; idempotent, and does nothing once the Friday deadline has passed (a game can't fairly be swapped after kick-off). A game postponed *after* the deadline still scores 0 for everyone.
- **A postponement TheSportsDB's own data doesn't reflect at all** (found live: Barnet v York City was rearranged to 27 Oct per the club's own site, but TheSportsDB still showed it `NS`, `strPostponed: "no"`, same original date — no signal anything was wrong) can't be caught by the above, or by any amount of re-querying TheSportsDB itself, since the error is in that source's own data. Catching this automatically would need cross-checking against a genuinely independent second fixtures API. Considered and **deferred, kept manual for now** — a real integration means signing up for and evaluating another provider's League One/Two coverage (API-Football was tried once already for this project and dropped for insufficient free-tier coverage, so it's not a given fix). Until then, this stays an on-request check: ask Claude Code to verify the week's 5 Predictor fixtures against outside sources before a deadline if there's reason to suspect one might be wrong.

- **BIG MONEY BONUS GAME (double points)**: each week one of the five Predictor fixtures is a fixture involving one of Sunderland, Stockport County, Stoke City, Nottingham Forest, Derby County or Mansfield Town (`BONUS_TEAMS`, `src/lib/bonus.ts`), picked at random from those playing that week and stored as `PredictorFixture.isBonus`. Points for that fixture are doubled at settlement (exact score 6, right result 2). It is shown with a "BIG MONEY BONUS GAME" banner on the Predictor screen and the everyone's-picks screen, and marked in the Friday email. If none of those teams plays that week there is no bonus game and all five are random. A postponed bonus fixture is replaced by another bonus-team fixture if one exists, otherwise by an ordinary one (bonus dropped for the week).

- **Competition balance across the month** (added 28 Dec 2026; `src/lib/predictorBalance.ts`, used by `selectPredictorFixtures`): each week's five games used to be an independent random draw, so the mix wandered (by December: 8 Premier League and 2 League Two games out of 25). Selection now remembers how many Predictor games each competition has already had **this calendar month** (by the week's window start; a new month starts from nothing) and tips every pick towards the competition furthest behind — the next game goes to the competition with the largest *weight ÷ (games so far + 1)*, ties random, random fixture within it. The bonus game is chosen first, from whichever competition with a bonus-team fixture is furthest behind. No competition supplies more than 2 of a week's five (relaxed only if too few competitions are playing to fill the week). The FA Cup has weight ½, so it gets about half a league's share when it is in play. Postponed games are avoided when enough others exist, and a postponed game is replaced from the same competition where possible. Replaying the real September–December weeks, the average gap between the most- and least-used league in a month fell from about 4–5 games to about 0–3 (0 in November and December; September and October still show a gap only because whole weeks had just two or three leagues playing, which no draw can fix). It only affects weeks drawn from now on; weeks already drawn are never re-drawn.

- **Easter egg**: backing Derby County to win (an LMS pick, or a Predictor scoreline with Derby winning) pops up a closable "Are you ok mate? 116 123" box. Client-side only; nothing stored.

## 8. Admin & player passcodes
No admin UI in the app at all — settlement, result overrides, and any manual week-skipping are managed directly on the backend/database, not through the site.

Players get a passcode after choosing their name on screen 1, so one player can't casually submit picks as another — but it's a lightweight gate, not real authentication (no signup, no password reset, no rate limiting beyond what's built in). Passcodes are set via the seed script (plaintext values live only in a local, gitignored env var, hashed with scrypt before being written to the DB) and distributed by whoever's running the pool. Fine for a group of friends; flagged here in case a future version wants proper auth instead.

## 9. Predictor season boundary
The Predictor table runs continuously through the whole season, including play-offs, and resets only once all league fixtures (play-offs included) are finished — ready for the next season to start fresh.

## 10. Stack (built and deployed)
- Frontend + backend: **Next.js (App Router)** — one deployable service, no separate React/Express split
- DB: **Postgres**, provisioned as a Railway plugin (not Supabase/Neon/SQLite)
- Fixture data: **TheSportsDB v1 API** (free tier — switched from API-Football, whose free plan doesn't cover the current season)
- Email: **Resend** free tier, plain HTTP call (section 6b)
- Scheduler: GitHub Actions weekly cron (**Tuesday**, see section 1, plus **Friday** for the deadline report, section 6b) hitting backend endpoints
- Hosting: **Railway** (hobby plan, ~$5/mo) — always-on, no sleep/cold-start, deploy via git push
- Fonts: **bundled in the repo** (`src/app/fonts`, loaded with `next/font/local`; Teko, IBM Plex Sans, IBM Plex Mono, Bangers — all OFL, see the README there). They used to come from Google Fonts at build time; on 28 Dec 2026 a deploy failed with "module-not-found" in `ibm_plex_sans … module.css` because Google's servers didn't answer during the build (the old version kept running, but the update was blocked). With the fonts in the repo a build needs no external network.

## 11. Fixture data — TheSportsDB v1 integration detail (verified against the live API)
Sticking with **v1** (free) rather than v2 (Premium-only, ~€9/month) — verified working for all four leagues, no need to pay.

**Auth**: the free tier has no personal key — everyone free uses the same shared key `123`. Our actual call volume (~12 requests once a week) is tiny next to the 30 requests/minute free rate limit — but the shared key's *reliability* isn't ours to control, and has caused four separate live incidents (a stale round pointer returning nothing for an overdue settlement, 429 exhaustion aborting a pull mid-week, a silent empty response for one league that resolved fine moments later, and a postponed fixture's real status code going unrecognized — see below). Client-side retries/pacing/idempotent-skip mitigate each as it's found, but don't fix the underlying shared-resource unreliability.

**Postponed status code**: `strStatus` for a postponed fixture is `"PST"`. An earlier version of the pull code (`POSTPONED_STATUSES` in `src/lib/fixtures.ts`) never actually included this — only `PPD`/`CANC`/`ABD` and a couple of text variants that don't match anything TheSportsDB actually returns — so a postponed fixture just stayed `pending` in our data forever, indistinguishable from one that simply hadn't kicked off yet. Found live: 6 of a week's 21 fixtures were genuinely postponed per the API but showed `pending` in our stored data. Fixed by adding `PST` (plus `SUSP`/`INT` for the same "no result" case). Didn't change scoring — both LMS and Predictor already treat a null-score fixture as a miss/0 regardless of the exact label — but the data itself is now accurate, which matters for the Predictor fixture swap above.

**Backlog**: a personal TheSportsDB API key (Patreon-supporter tier, ~€3-9/month) would give a dedicated rate limit and likely eliminate this whole class of issue. Deferred for now — current mitigations are good enough to catch and manually recover from failures when they happen, and our volume is low enough that it isn't urgent. Revisit if these incidents keep recurring or become too disruptive to manually patch around.

**League IDs** (confirmed working, verified live for all four):
- Premier League: `4328`
- Championship: `4329`
- League One: `4396`
- League Two: `4397`

**Endpoints tried, and what actually works:**
- `eventsnextleague.php?id={leagueId}` — only returns the single next unplayed fixture, not "~15 upcoming" as first assumed. Not usable as the main pull source, but useful for discovering the current round number (`intRound`).
- `eventsseason.php?id={leagueId}&s={season}` — hard-capped at exactly 15 events total per league regardless of params (confirmed identical across all 4 leagues). Works by coincidence in week 1 of a season, silently useless later. **Do not use.**
- `eventsround.php?id={leagueId}&r={round}&s={season}` — **the correct endpoint.** Returns the full round (10 fixtures for the 20-team Premier League, 12 for the 24-team Championship/League One/Two), for both future (unplayed, `strStatus: "NS"`) and past (finished, `strStatus: "FT"`, scores populated) rounds.

**Pull job (Tuesday)** — for each of the 4 leagues (changed 3 Nov 2026 — see below for why):
1. For each calendar date in the Fri–Mon window (4 dates), call `eventsday.php?d={YYYY-MM-DD}&l={leagueId}` and merge the results. Calls are spaced 2.5s apart (30/min free-key limit).
2. A league that comes back with no events at all is swept once more before being accepted as "no fixtures this week" — an empty 200 can be a transient API blip, indistinguishable from a genuine thin week (e.g. FA Cup first-round weekend, international break).
3. Filter to `dateEvent` inside the window (belt and braces), upsert each fixture by `idEvent` (stored as `external_id`, needed for settlement), with `strHomeTeam`, `strAwayTeam`, `strTimestamp` (UTC kickoff).
4. A league that already has fixtures stored for the game week is skipped, so a retry after a partial failure only re-fetches what is missing.

**Why the pull was changed from `eventsnextleague` + `eventsround` to `eventsday`:** two problems found on 3 Nov 2026. (a) *Personal (paid) API keys get a 404 "API endpoint not found" on `eventsround.php`* — the whole weekly pull failed as soon as a personal key was configured, even though the free key `123` served the same call. `eventsday`, `eventsnextleague`, `eventsseason`, `eventspastleague` and `lookupevent` all work with both. (b) *The "next round" pointer is unreliable for League One / League Two*: it was stuck on a catch-up round of rescheduled midweek games (round 9, dated 3 Oct, 27 Oct, 3 Nov, 24 Nov…), so the real weekend rounds were never fetched. Week 7 (30 Oct–2 Nov) had 12 League One + 12 League Two games and the old pull found none. TheSportsDB round numbers are not chronological, so any round-based approach is fragile. Asking by date avoids both. The free key also returns noticeably *partial* data for `eventsday` (e.g. 7 of 10 Premier League games), so the personal key matters for correctness, not just rate limits.

**Settlement job (Tuesday, before pulling new fixtures)** — re-sync each still-pending stored fixture with `lookupevent.php?id={idEvent}` (one call per fixture, paced; fixtures that already resolved are skipped, so a retry is cheap). It does not depend on any round pointer. A fixture still `"NS"` (or a postponed/cancelled status) at settlement time = no result per the rules in section 2.

**Rearranged games** (found 1 Dec 2026): a postponed game that gets a new date keeps its `idEvent`. As `external_id` is unique, the pull stores the later week's copy as `{idEvent}#{gameWeekId}` and leaves the original week's row untouched; `sportsDbEventId()` strips the suffix for API lookups. Previously the upsert overwrote the old week's result and the game never appeared in the new week.

**FA Cup** (added 1 Dec 2026): TheSportsDB league id `4482`, pulled with the four leagues and **Score Predictor only**. It is stored as a `League` row (created by the pull, no migration) but is never an LMS league — no lives, no LMS columns (`LMS_LEAGUE_WHERE`, `src/lib/competitions.ts`) — and it has no effect on whether LMS is skipped. Cup games join the random Predictor pool, including the bonus game when a bonus team is playing. The API gives the score **after extra time** (a shootout stays a draw: `PEN` with level scores) and no separate 90-minute score, so predictions are judged on that; the app says so on the Predictor and everyone's-picks screens and in the FAQ.

**Season string**: TheSportsDB wants `"2026-2027"` format — the year football's August kickoff falls in, and the year after.
