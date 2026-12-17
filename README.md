# Spellbound Chess

Play chess against living stone pieces. They march square by square, wind up and strike, and shatter what they capture. Win games to raise your Elo rating and climb the leaderboard.

Built to be shown on Tableau Public through a Web Page object, with the game hosted here on GitHub Pages.

**Play:** https://luigicicciari.github.io/spellbound-chess/

## Features

- A 3D stone battlefield: original carved warriors that march, fight and shatter (flat 2D board as an automatic fallback; add `?flat` to the address to force it)
- Personality: every piece type has idle habits (pawns glance around, knights paw the ground, rooks settle their weight, bishops sway, the queen surveys the board, the king leans on his sword) and its own reaction when attacked (a pawn flinches, a knight rears, a rook braces, the queen squares up). Pieces also stand to attention, hesitate when sent into danger, celebrate captures, and the king kneels in surrender
- ▶ Watch mode: the computer plays itself so you can enjoy the battles without playing
- Seven computer levels, each 400 rating points apart: Apprentice (400), Adept (800), Master (1200) use the game's own engine; Archmage (1600), Grand Archmage (2000), Elder (2400), Eternal (2800) use Stockfish
- Optional clock (10 min, 5 min, 3 min + 2 s) shown in the board's corners; Normal / Fast / Cinematic animations (Cinematic swoops the camera in for big captures)
- Click, drag, or type moves (`Nf3`, `e2e4`)
- Animated moves, captures, promotions, castling and checkmate, with synthesized stone sound effects
- **Casual** and **Rated** modes. Casual is for practice: take back moves, ask Stockfish for a hint (shown as an arrow), and see which of your pieces are in danger (attacked and undefended, or attacked by a cheaper piece). Rated games count on the leaderboard. The mode is fixed once a game starts; newcomers start in Casual.
- 📜 **Battle report** after every game: Stockfish analyses each move (in the background, cached), then shows a chart of White's winning chances, your accuracy and the stones' (based on Lichess's method, without its extra weighting for sharp positions, and its 10/20/30-point inaccuracy/mistake/blunder thresholds), captures, your three costliest moves with the better move (Review jumps straight to the position, with ▶ buttons to play your move or the better one), your best move (one that matched Stockfish's first choice at an important moment) replayed with the cinematic camera, Copy PGN and Open in Lichess. Undo in Casual also puts the clocks back.
- Opening names in the move list (a hand-picked list of about 90 well-known openings) and in the battle report and PGN
- LEVELS leaderboard tab: who has beaten each computer level most often; win streaks in the rating tile
- Casual mode warns before a move that would stalemate the stones while you're ahead; a stalemate result explains what happened
- Rated games are checked on the server: the `submit-game` Edge Function (in `supabase/functions/submit-game/index.ts`) replays every move with the game's own rules before the database rates the game
- Clicking a tall piece picks that piece; clicking the same spot again picks a shorter piece hidden behind it
- Elo rating: the first time you finish a Rated game you pick a name and New (400), Sometimes (800) or A lot (1200); after that Rated games save automatically. Ratings move fastest for your first 10 games. ALL TIME, TODAY and MINE leaderboard tabs
- At levels 4–7 Stockfish decides whether to accept a draw offer (offers open after move 20)
- You pick the name that shows on the leaderboard and can change it with the ✎ button, which also shows a recovery code for using your rating on another device
- Works on phones: the board fills the screen width, the controls sit right under it, and the battle report opens full screen. In Tableau, add a Phone device layout holding the same Web Page object.
- Respects your system's reduced-motion setting
- **Phones:** upright, the board sits on top with the controls below. Held sideways, the board stays pinned on the left at the full visible height while the page scrolls, so a swipe up lets Safari tuck its address bar and tabs away and the board grows; the narrower right column (header, controls, leaderboard) folds into a slim icon rail with ⇥ and comes back with ☰ (remembered). Pop-ups scroll on short screens. The screen stays awake while a game or puzzle is being played
- A label next to the status line always shows the mode (Casual, Rated or Puzzle); short messages appear over the board where you're looking (puzzle start, wrong move, hint)
- ♪ cycles sound On → Quiet (lower and softer) → Off
- **Send feedback**: a one-box form, opened from 💬 Feedback next to the status line, in How to play and on the game and puzzle result cards. Messages go to a private `feedback` table with the optional name, the player ID if the player has a leaderboard name, and technical details (device and browser, screen and window size, game version, 3D or flat board, and the game's state: mode, level, phase, move count, puzzle day; no moves, no recovery code); nobody can read them through the site. Read them in Supabase → Table Editor → feedback (tick `done` when handled)
- **Privacy and deleting data:** [privacy.html](privacy.html) is the privacy policy (contact spellbound@cicciari.com). Players can delete everything from ? → Delete my data or ✎ → Delete my data: the `delete_player` database function (`supabase-update-v1.1.8.sql`, needs the player's private key) removes their player row, games, puzzle results and feedback, then the game clears its local storage. `supabase-update-v1.1.10.sql` keeps deleted player IDs on a private list so another tab or device can't recreate the player. Both are required by the app stores.
- **Visit counts:** the page loads [GoatCounter](https://www.goatcounter.com) (spellbound.goatcounter.com), which counts visits and where they came from without cookies or personal data. The game also counts a few anonymous events (game started/finished, Watch, puzzle started/solved, feedback opened, a leaderboard name picked, surrender accepted/declined, next step used, friend challenge created/shared/accepted/played/finished, data deleted): event names only, never moves, names or player IDs. If the counter is blocked, the game works the same.
- **Add to Home Screen** (phone browser menu) gives an app icon and opens full screen. On iPhone, a home-screen app keeps its own storage separate from Safari, so use the recovery code in the ✎ name dialog to bring your rating across
- ✦ **Runes and streaks** (v1.3): finishing games, puzzles and friend games earns runes (more for wins at higher levels; games under 10 moves earn none), the first game each day earns double, and any day you play keeps your 🔥 play streak, with bonus runes at 3, 7, 14, 30 and 100 days. Runes buy embers (up to 2): an ember relights the streak flame after a missed day, automatically. Names are unique, ignoring capitals (v1.3.2). Kept in the browser and, for named players, saved online (v1.3.1, `supabase-update-v1.3.1.sql`) so they follow the player to other devices via the recovery code; never bought with money
- 📜 **Daily quests and badges** (v1.4): three quests a day, the same for everyone (win a game, give 5 checks, capture with knights, castle, solve the puzzle…), 15 runes each and a 40-rune chest for all three; 16 badges (first win, checkmate, beat Level 7, beat every level, 7- and 30-day streaks, flawless puzzle, friend games…) worth 25 runes each. Saved online with the runes for named players and merged across devices (`supabase-update-v1.4.0.sql`)
- 🛍 **Rune shop** (v1.4.1): spend runes on embers, two stone styles (Frost & Deepwater, Pale Jade & Forest) and two boards (Grey Marble, Mossy Ruins). Looks only: the same shapes, sizes, rune colours and hit areas, white stays light and black stays dark, and each player sees only their own choice. Purchases go through the server (`rewards_buy`), which checks the price and balance and charges once even if the answer is lost or two devices buy at once. Every reward save carries a transaction ID, so a retry is never counted twice, and a generous daily rune limit (2,000, set in `reward_config`) counts the day in the player's own time zone. No real-money purchases
- 🔑 **Optional accounts** (v1.5.0, shown with `?accounts=1` while it is tested): sign in with an email and a 6-digit code (no password) from the ✎ name dialog, and your player follows you to any browser, Tableau or a future app. An account points at your existing player; nothing is merged or copied. Each device gets its own key that can be signed out on its own; "Sign out other devices" and "New backup code" need a fresh emailed code. Recovery codes keep working as a backup. Guests play exactly as before
- 👥 **Play a friend** (v1.2): turn-based games by link, like Words With Friends. Create a challenge (pick White, Black or Random), share the link, and you each move whenever you have time; the page checks for the other player's move every 20 seconds and whenever you come back to it, and an orange dot on 👥 shows when it's your turn in any game. Draw offers, resign, rematch (colours swap), and a "Nudge" message to send. A challenge link expires after 7 days; a game with no move for 14 days goes to the player who was waiting; up to 20 games at once. Not rated, no clock, no undo or hints. Needs a leaderboard name. Every move goes through the `friend` Edge Function, which replays the game with the game's own rules before the database saves it
- 🧩 **Daily puzzle**: one position a day, the same for everyone (new at midnight UTC). The stones play their move, you find the winning line; a wrong move is a slip and you try again (the piece shakes its head and a message says so); after 3 slips a Hint shows which piece to move (it counts as a slip); a short explainer appears before your first puzzle; any move that gives checkmate counts. Mondays are easiest and Sundays hardest. You get your time, slips, a day streak and a result to share; named players appear on the PUZZLE leaderboard tab (first-try solves first, then fastest). The puzzle server checks the line and the database keeps the time from when the puzzle first opens (a solve under 3 seconds is refused), so a time can't simply be typed in. Slips are counted by the browser, and a determined cheater could still read the answer: the board is for fun, not proof

## Online leaderboard (optional)

Scores are kept in each player's browser until you connect a free [Supabase](https://supabase.com) project:

1. Create a project, open **SQL Editor**, paste `supabase/supabase.sql` and run it, then run the updates in `supabase/migrations/` in version order (each file says what it does; see the list below). In short: `supabase-update-v0.5.sql` and `-v0.6.1.sql`. Deploy the Edge Function in `supabase/functions/submit-game/index.ts` (Edge Functions → Deploy a new function → Via Editor, name `submit-game`, turn off "Enforce JWT verification"), then run `supabase-update-v1.0.sql`. For the daily puzzle, run `supabase-update-v1.1.sql` and `-v1.1.1.sql` and deploy `supabase/functions/puzzle/index.ts` the same way (name `puzzle`, JWT verification off); it reads the puzzle list from this site's `puzzles.json`. For friend games, run `supabase-update-v1.2.0.sql` and `-v1.2.1.sql` and deploy `supabase/functions/friend/index.ts` (name `friend`, JWT verification off).
2. In **Project Settings → API Keys**, copy the **Publishable key** (starts with `sb_publishable_`) into `config.js`, and copy the **Project URL** from **Project Settings → Data API** (or the project's Connect screen).
3. Commit. The leaderboard chip changes from ○ LOCAL to ● LIVE.

The publishable key is safe to publish. Visitors can read the leaderboard but can't write to the tables directly: games are saved only through the `submit_game` function, which checks the player's private key (stored as a hash, never readable), sanity-checks the game, rate-limits saves, and calculates the Elo change on the server. Never put a secret key (`sb_secret_...`) or `service_role` key in this repo. To take someone off the leaderboard, open **Table Editor → players** and tick `hidden` on their row.

Each browser also replays its games' moves and refuses to submit any that are illegal or whose result doesn't match the final position.

## Files

| File | What it does |
|---|---|
| `index.html`, `style.css` | Page layout and dark stone theme |
| `rules.js` | Chess rules: legal moves, check, castling, en passant, promotion, draws |
| `engine.js`, `engine.worker.js` | The game's own computer opponent (levels 1–3), run off the main thread |
| `sf.js` | Runs Stockfish for levels 4–7 |
| `engine/` | Stockfish.js 17.1 lite single-threaded (`stockfish-17.1-lite-single-03e3232.js` + `.wasm`), GPLv3, from [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js) |
| `render3d.js` | 3D board, original stone warriors and battle animation ([three.js](https://threejs.org) 0.170.0, MIT, served from `vendor/three.module.min.js` so no third-party site is needed) |
| `render.js` | Flat SVG board, used when 3D isn't available |
| `audio.js` | Sound effects made with WebAudio (no audio files) |
| `account.js` | Accounts (v1.5.0): the sign-in client (Supabase Auth's email code API), where credentials are kept, anonymous diagnostics, the guarded store that stops a stale tab writing a player's data, and parking/switching profiles on a device |
| `ladder.js` | Saving games, verification, Elo, and the leaderboard |
| `main.js` | Game flow and controls |
| `config.js` | Supabase settings (empty = local mode) |
| `manifest.webmanifest`, `icon-*.png`, `apple-touch-icon.png` | Add to Home Screen: app name, colours and the original rook-and-rune icon |
| `puzzles.json` | The daily puzzles: 1,092 days (156 weeks, to 18 Nov 2029, no repeats) from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (public domain, CC0), rated 1000–1650, popularity 90+, 2,000+ plays, one per source game, each checked with the game's own rules. Day 1 = 23 Nov 2026 (UTC); the list repeats after the last day. Adding puzzles to the end never changes earlier days |
| `supabase/supabase.sql` | Database tables and access rules (run first on a new project) |
| `supabase/migrations/` | One-time database updates, run in version order (listed below), and `supabase-rollback-v1.4.1.sql` |
| `supabase/functions/` | Server-side checks: `submit-game` (replays rated games), `puzzle` (checks puzzle solutions; the database times them) and `friend` (friend games: checks every move) |

### Database updates (`supabase/migrations/`)

Newest first. Each one is run once in Supabase → SQL Editor, after the ones before it.

- `supabase-snapshot-before-v1.5.0.sql`: optional, after the backup. An in-database snapshot (rows and function definitions in a private `backup_v141` schema) for looking up old values. **Not a backup**: no policies, grants, constraints or sign-ins, and it is lost with the project. The backup is `supabase/backup/` (see "Backup and restore")
- `supabase-verify-v1.5.0.sql`: run right after the update. Checks grants and RLS as the real `anon` and `authenticated` roles, the patched secret checks and the maintenance schedule; every row should say PASS
- `supabase-update-v1.5.0.sql`: Optional accounts: `player_accounts` (one account ↔ one player), `player_keys` (revocable device keys), `player_key_ok()` used by the 5 functions that check a secret, fresh-sign-in checks (`account_ctx`, action-bound re-verification), notices, disputes, the account log, deletion jobs, anonymous diagnostics, and `account_maintenance()` scheduled hourly with pg_cron (retention and deletion retries). `supabase-rollback-v1.5.0.sql` is a compatibility rollback: it removes what browsers can call for accounts and keeps data, device keys and scheduled maintenance
- `supabase-update-v1.5.8.sql`: Limits against scripted spam and an hourly health watch (see "Spam limits and the health watch"). `supabase-verify-v1.5.8.sql` checks it; `supabase-rollback-v1.5.8.sql` undoes it and keeps every row
- `supabase-update-v1.5.10.sql`: Game tickets and the "counts / doesn't count" rules for rated games, too-quick puzzle solves left off the board, and rune colours in the shop (see "Fair play rules"). Then deploy the `submit-game` and `puzzle` Edge Functions from the same release. `supabase-verify-v1.5.10.sql` checks it; `supabase-rollback-v1.5.10.sql` undoes it (redeploy the v1.5.9 Edge Functions first) and keeps every row
- `supabase-update-v1.4.1.sql`: Safer rewards and the shop: `reward_txns` ledger (each save and purchase ID counted once), `rewards_buy`, `reward_items` (prices), `reward_config` (`daily_cap`), the player's stored time zone. `supabase-rollback-v1.4.1.sql` undoes the functions
- `supabase-update-v1.4.0.sql`: Quests, badges (and later unlocks) saved online: `rewards_merge_extra()` merges each device's progress so nothing earned is lost
- `supabase-update-v1.3.2.sql`: Unique player names: renames existing duplicates (Filippo2), refuses taken names, `handle_available()` for the name box
- `supabase-update-v1.3.1.sql`: Runes, streak and embers saved online for named players (`player_rewards`, `rewards_sync`); removed by Delete my data. Embers are called `shields` in the code and the database (`shields`, `SHIELD_COST`, `SHIELD_MAX`); "Ember" is only the name players see
- `supabase-update-v1.2.1.sql`: Friend-game fixes: one rematch per game; a game where nobody moved expires after 14 days with no winner
- `supabase-update-v1.2.0.sql`: Friend games: `friend_games` and `friend_moves` tables (no browser access) and the functions the `friend` Edge Function calls; Delete my data also ends or empties the player's friend games
- `supabase-update-v1.0.sql`, `-v1.1.sql`: v1.0: only the Edge Function can save games. v1.1: puzzle results table, leaderboard view and streaks. v1.1.1: 3-second floor on solved times; hidden players left out of puzzle history. v1.1.3: private feedback table, 5 messages a day per browser
- `supabase-update-v0.4.sql`, `-v0.5.sql`, `-v0.6.1.sql`: One-time database updates (v0.5 adds the players table and the secure save function; v0.6.1 checks that results match how the game ended, filters names on the server, and adds a `hidden` switch)

## Maintainer notes: accounts (v1.5.0)

Everything below runs in Supabase → SQL Editor. Nothing here is reachable from the game.

**Helping a player who can't get back in.** Ask for the reference shown on the error screen and roughly when it happened. Look at `account_diag` around that time for the step and error type, then at the player's `account_events` and `player_secret_history`. If they still have a recovery code (current or past), the dispute steps below apply.

**A disputed account link** (a `link_disputes` row; it is also copied into `feedback` with `where_from = 'dispute'`):

1. Read the dispute, then the player's `account_events`, `player_secret_history` and `player_keys`.
2. To stop credential changes while you look into it: `select admin_hold('<player_id>', now() + interval '7 days', 'reason');`. Play continues.
3. Work out who held the code first: which code each side has (`code_version` is `code:` plus the first 16 characters of the code's SHA-256, or `key:` plus a device key id; compare with `player_secret_history.secret_hash` and `players.secret_hash`), when each code was valid, which devices played the rated games before the link, and each device's first and last use.
4. Email both contacts. Ask the reporter for things only the owner would know (recent opponents, rating, device).
5. If the link was wrong: `select admin_unlink('<player_id>', 'reason');` then `select admin_restore_code('<player_id>', <history id the reporter holds>);`. The reporter's device plays again at once and can save the player to its own account.
6. If the link was right: `select admin_release_hold('<player_id>');`, set `status = 'rejected'` and reply.
7. Record the outcome in `link_disputes.resolution` (and `status = 'upheld'` or `'rejected'`; `resolved_at` is set for you, and the 365-day retention starts then).

Reports are limited per credential: 3 a day for each recovery code (current, or replaced within 180 days) and each device key, and 10 a day per player in all. A report never restricts the account; only `admin_hold` does.

**Weekly check (daily in the first week after launch).** In the Table Editor, open `feedback` and read the rows where `done` is false. Reports about account links arrive there (`where_from = 'dispute'`), and so do account deletions that need a person (`where_from = 'maintenance'`). Maintenance adds one item when a deletion is still unfinished after a day, has failed 10 times, or was refused because the account has a player. Then run `select public.admin_maintenance_status();` and check that `last_run` is within the last two hours. Nothing emails you, so this check is how problems get noticed.

**Is maintenance running?** `select public.admin_maintenance_status();` shows the last run, what it deleted, open disputes, and any account deletion whose sign-in removal failed 10 times (`deletions_exhausted`, with the last error). Runs are listed in `maintenance_runs`, and pg_cron's own history is in Supabase → Integrations → Cron. To run it by hand: `select public.account_maintenance();`.

**A deletion that is stuck** (a `maintenance` item in `feedback`, or `deletions_exhausted` is not empty): the player is already deleted and the account can't be used. Fix the cause shown in `last_error`, delete the user in Supabase → Authentication → Users, then `update account_deletions set auth_deleted_at = now() where user_id = '<id>';`. The privacy policy promises this within 30 days of the request. `has_player` means the account has a player linked again, which shouldn't happen. Don't delete it: find out how. Mark the feedback item done when it's finished.

**What is kept, and for how long**

| Data | Deleted when | By |
|---|---|---|
| Player, rating, games, puzzles, rewards, purchases, friend-game links | "Delete my data" / "Delete account" (immediately) | `player_purge` |
| Email address and sign-in sessions (Supabase Auth) | "Delete account", same step; retried if it fails | `account_delete_auth`, `account_maintenance` |
| Link between account and player | With the player or the account (cascade) | foreign keys |
| Device keys | With the player. A signed-out key is deleted 90 days after sign-out. A key unused for 180 days stops working and is deleted at 270 days. | cascade, `account_maintenance` |
| Hashes of replaced backup codes | With the player, or 180 days after replacement | cascade, `account_maintenance` |
| Notices | With the player, or after 90 days | cascade, `account_maintenance` |
| Account log (`account_events`) | With the player and with the account, or after 365 days | `player_purge`, `account_confirm`, `account_maintenance` |
| Requests for protected steps (`account_actions`) | With the account, except the confirmed deletion request. Unused requests a day after they expire; others 30 days after confirmation. | `account_confirm`, `account_maintenance` |
| Disputes and their feedback copy | Not with the player. Kept while open, then 365 days after resolution. | `account_maintenance` |
| Deletion jobs | 30 days after the sign-in is removed (an unfinished one stays and is reported) | `account_maintenance` |
| Diagnostics (`account_diag`, anonymous) | After 30 days | `account_maintenance` |
| Maintenance run log | After 30 days | `account_maintenance` |
| Deleted player marker (`deleted_players`, random ID only) | Kept | (as in v1.4) |
| Other feedback | As in v1.4 (deleted with "Delete my data" by client ID) | `delete_player` |

**After a rollback** (`supabase-rollback-v1.5.0.sql`): signed-in devices keep playing on their device keys, and recovery codes work everywhere. On a signed-in device, the v1.4.1 screen shows `player id.device key` as the "recovery code". It works, but it stops working if the device is signed out or unused for 180 days, so treat it as temporary and use step 3 below for a real code. A player saved to an account who has lost every credential can't sign in, because the Account section is gone. To help them:

1. Ask for the account's email address and the player's leaderboard name. Check them together: `select u.email, p.handle, p.player_id from auth.users u join player_accounts a on a.user_id = u.id join players p on p.player_id = a.player_id where u.email = '<email>';`.
2. Reply only to that email address, asking them to confirm the request (this proves they control it).
3. `select public.admin_issue_code('<player_id>', 'verified by email <date>');` returns a new recovery code once. Send it only to that address. Their old code stops working; signed-in devices keep working.
4. To sign out a lost device as well: `select public.admin_revoke_keys('<player_id>', 'lost device');`.


## Spam limits and the health watch

Since v1.5.8 the database refuses floods from a script, while a real player never notices. Every refusal says "busy", and the game treats that as "try again shortly" and keeps unsaved rewards. All numbers are rows in `reward_config`; change them in the Table Editor, no release needed.

| Setting | Default | What it limits |
| --- | --- | --- |
| `new_players_per_min` / `new_players_per_day` | 30 / 1,000 | brand-new players, site-wide |
| `sync_per_min_player` / `sync_per_day_player` | 20 / 400 | reward saves per player |
| `sync_per_hour_site` | 3,000 | reward saves, site-wide |
| `unknown_tombstones_per_hour` | 200 | "deleted" markers for ids that were never players (real deletions are never limited) |

A retried save that already landed is answered from the reward ledger before any limit, so nothing is ever credited twice; the ledger is never pruned.

`health_watch()` runs hourly (pg_cron job `spellbound-health-watch`). When the database passes `alert_db_mb` (300 MB, of the Free plan's 500 MB) or the last 24 hours bring more than `alert_new_players_day` new players (300), `alert_syncs_day` reward saves (20,000) or `alert_feedback_day` feedback messages (200), it leaves one note a day per measure in the feedback inbox (where_from `maintenance`). If the note isn't explained by real players: look at the newest rows in `players`, hide spam names with `hidden`, and lower the matching limit. Run `select public.health_watch();` in the SQL editor to see the current numbers.

## The polished look (v1.6)

Since v1.6 everyone gets the polished look by default: the sky and round floor, the camera you can turn, capture close-ups (Close-ups: Off turns them off), the victory moment, the welcome card for new visitors, the result card with the runes you earned, and no empty rating or Moves boxes before your first game. Add `?polish=0` to the address to switch it off on that device (remembered), and `?polish=1` to switch it back on.

## Finding rated games (v1.8)

New players learn about rated play in four places:
- the welcome card has a **🏆 Play rated** link (it asks for a name, no sign-up) and a line saying a name can be picked any time;
- after any casual game (win, loss or draw), a player without a name gets **Pick a name** on the result card; a player with a name gets **Play rated next**;
- the Leaderboard shows **Not on the board yet? Pick a name, play Rated** to players without a name;
- the New game sheet keeps its Casual / Rated switch.

## Review fixes (v1.11.1)

An independent security review and an independent UI/UX review (15 Dec 2026). Fixed:
- Database (`supabase-update-v1.11.1.sql`, functions only): the inviter's 10-a-month limit counts the reward ledger (deleting invited players no longer resets it) and is locked per inviter (two rewards at once can't both slip under it); Challenge opens a game already going between the two players instead of starting another (no filling someone's 20 game slots). Checks: `supabase-verify-v1.11.1.sql`; undo: `supabase-rollback-v1.11.1.sql`.
- Offline helper: only the game's own page is kept as the offline home page (opening the privacy page no longer replaces it).
- Phones: every dialog sits above the tab bar (Battle report, How to play, shop… could be stuck behind it); the result card is compact on short phones; the game's play bar steps aside during a puzzle and the Puzzle tab is lit; a gear icon for Settings; bigger welcome links.
- Everywhere: the status line says what moved in words ("Stones moved a knight (Nf6)"); "Not rated" is a small note; a failed challenge shows its reason instead of vanishing; "1 move" not "1 moves"; the knight lesson's king no longer hides the knight.
Not changed (noted): fake-account invite farming is capped at 10 rewards a month; the site-wide new-player brake can be tripped by a script (needs per-device limits on the server, planned with notifications).

## Feels like an app (v1.11.0)

- **Offline**: `sw.js` keeps the game's files on the phone. With no connection the game still opens and plays Casual games against levels 1–3 (levels 4–7 too once Stockfish has been used online). The page itself is always fetched fresh when online, versioned files (`?v=`) are kept until the next version, and the old copy is removed when a new version takes over. Server calls (leaderboard, friends, rewards) are never cached. Not used inside embeds (Tableau). Losing and regaining the connection is announced.
- **Home screen**: after your third finished game on a phone, a tip offers "Add Spellbound to your home screen" (Android: the browser's own install; iPhone: the Share steps). "Not now" waits two weeks; once installed it never shows. Manifest and icons as before.
- **Vibration**: a small buzz on moves, captures, checks and wrong moves, where the phone's browser allows it (Android; iPhone browsers don't). Settings → Vibration On/Off. Off with "reduce motion".

## Tutorial (v1.10.0)

For people who don't play chess: eight short lessons on the real board (pawns, pawn captures, rook, bishop, knight, queen, check, checkmate). You play White; each lesson asks for one move, explains a wrong one without playing it, and has **Show me** (an arrow). The coach card sits beside the board, or under it on a phone, so it never covers a square. Finishing gives 25 runes once, then **Play Level 1**. Opened from the welcome card ("📖 Learn" on a phone) and from How to play. Lessons don't count toward quests or the leaderboard.

## Invites and sharing (v1.9.0)

- **Invite a friend** (Friends): your link is the game's address with `?i=CODE`. A new player who arrives through it, or through one of your friend-challenge links, picks a name and finishes a first real game (a counted rated game, or a friend game of 20+ half-moves): you both get **100 runes**. The inviter's reward is limited to 10 a month; "new" means named in the last 48 hours with no game finished. The server decides everything (`supabase-update-v1.9.0.sql`): the runes go into the balance and the reward ledger once per person per invite, from triggers that can never stop a game from saving. Settings live in `reward_config` (invite_runes, invite_monthly_cap, invite_new_hours, invite_friend_plies).
- **Share**: the daily puzzle's result and a win ("I beat Level 4, Archmage, in 23 moves") share with your invite link; on a phone through the share sheet, elsewhere copied.
- Without the database update the invite box stays hidden and shares use the plain address. Undo: `supabase-rollback-v1.9.0.sql` (keeps runes already given and their ledger rows). Checks: `supabase-verify-v1.9.0.sql`.

## Friends (v1.8.1)

- On a phone, Friends slides up like the other tabs (the friend window's contents live in the sheet). On a desktop the "Play a friend" window is unchanged apart from the new list.
- **Your friends**: one row per person you played in the last 30 days, with your score against them (wins, losses, draws), whose move it is, and one button: **Play** / **Open** for the game you have going, or **Challenge**, which starts a new game straight away (colours swapped, no link needed; it reuses the rematch of your last game together). The 30 days are how long the server keeps finished friend games.
- **v1.8.2** (database update `supabase-update-v1.8.2.sql` + the friend Edge Function): the list is all-time (finished friend games are never deleted), and Challenge lets you pick White, Black or Random. Two new functions, `friend_people` and `friend_challenge`, callable only by the Edge Function; you can only challenge someone you have played. Without the update the website falls back to the 30-day list (tested both ways). Undo: `supabase-rollback-v1.8.2.sql`. Checks: `supabase-verify-v1.8.2.sql`.

## Phone layout (v1.7; on by default on phones since v1.7.6)

Since v1.7.6 the phone layout is the default on touch phones. `?phone=0` switches back to the classic layout for that browser (remembered); `?phone=1` switches it on again. Desktops, tablets and embeds (Tableau) never use it.

On a touch phone, `?phone=1` turns on the phone layout (remembered on that device; `?phone=0` turns it off): the board first, Undo/Hint/Danger (or Draw/Resign in a Rated or friend game) and More under it, a contextual main button (New game when idle, small during a match, the next level or Play again after a result), a tab bar (Play, Puzzle, Friends, Progress, Leaders), and sheets for New game, Progress, Leaderboard, More and Settings that slide over the live board. A Skip button ends a move's animation (a capture close-up included). It never turns on on a desktop, a tablet or inside an embed such as Tableau. The code is `phone.js` and the `html.phone-ui` rules in `style.css`; tests: `tests/ui/phone_v17.py`.


**v1.7.4 refinements**
- Result card: the outcome and rewards come first; "Not rated" is a small note. One big button (Next: Level N after a win, otherwise Play again or Rematch), one smaller one beside it, and Battle report / Replay in a row underneath.
- Readability: sheet text is at least 12 px, and buttons are at least 44 px tall.
- Turn status: the status line has a colour marker (blue = your move, pulsing orange = the other side is thinking, gold = game over). While a sheet is open, a dot on the Play tab shows the same. Coming back from a sheet, the Puzzle or Friends window, or another app, the status line flashes once.

**v1.7.5 fixes (from the video check)**
- Sideways, the result card shows the outcome on the left and the actions on the right, and opens at the top (it used to open scrolled down, hiding "Victory").
- "Pick a name" on the result card is a quieter outline button.
- New game stays small during a new game's "armies rise" intro, and the status reacts at once instead of on the next 200 ms tick.

## Fair play rules (v1.5.10)

A browser game can't be made cheat-proof: the player's own device plays the game, and anyone can send the server a made-up game or ask a chess engine for the puzzle answer. So the server makes cheating slow and limits what it can win. Every game is still saved; one that breaks a rule is saved as "not counted" (no rating change, not on the boards), and the game says why.

| Rule | Setting (default) | Not counted as |
| --- | --- | --- |
| A rated game gets a ticket from the server when it starts; the save must bring it back (same player, level and colour, used once, under 8 days old). No ticket: offline at the start, or an older page | `tickets_per_hour_player` (60), `tickets_per_hour_site` (3,000) | `no_ticket`, `bad_ticket` |
| A win or draw can't come faster than `win_min_seconds` (15) or `win_ms_per_ply` (500 ms) per move after its ticket | as named | `too_fast` |
| A win at a level more than `implausible_gap` (800) above your rating (level 1 = 400 … level 7 = 2,800) | `implausible_gap` | `implausible` |
| Net rating gain per player per UTC day | `rating_gain_per_day` (200) | counted, but the gain is trimmed (`daily_cap`) |
| A puzzle solve faster than `puzzle_floor_ms` (5 s) plus `puzzle_floor_per_move_ms` (2 s) for each extra move is solved but not ranked; under 3 s is refused, as before | as named | `puzzle_results.ranked = false` |

The reasons are in `games.not_counted_reason`. To look for trouble: `select not_counted_reason, count(*) from games where created_at > now() - interval '7 days' group by 1;`

## Backup and restore

The project is on Supabase's Free plan, which has **no scheduled backups**. A backup is something you make yourself, on your Windows computer, with `supabase/backup/backup.ps1`. It is read-only on the database. How it was tested: on a local server laid out like Supabase (`postgres` is not a superuser; Supabase's own roles and their default privileges, extensions, sign-in and cron schemas). The whole round trip ran as `postgres`, before and after the v1.5.0 migration. Every row, function, view, trigger, constraint, index, RLS policy, grant and default privilege came back identical. The restored copies passed the game's test suites, and the v1.5.0 migration then ran on the restored v1.4.1 copy with every verify check passing. The local tools are version 16, production is 17, and the commands are the same. It was then rehearsed on real Supabase on 12 Dec 2026 ("Deploying v1.5.0", step 2): a production backup restored into a new project matched every fingerprint line once `acl.sql` also restored `postgres`'s default privileges (fixed in the kit).

**What a backup contains:** the `public` schema (tables, views, functions, triggers, RLS policies, grants, default privileges), every row in it, and the sign-in accounts (`auth.users`, `auth.identities`). **What it does not contain** (not in any database backup): Auth settings, SMTP and email templates, API keys, Edge Functions and their secrets, sign-in sessions (people sign in again; device keys and recovery codes keep working), and pg_cron's schedule (the restore recreates it).

**One-time setup:** install the PostgreSQL 17 command-line tools. The database is Postgres 17, and older tools refuse it. Use the EDB installer for PostgreSQL 17 (https://www.enterprisedb.com/downloads/postgres-postgresql-downloads) and tick only **Command Line Tools**. No database server is needed.

**Making a backup**
1. In Supabase, click **Connect**, choose **Session pooler**, and copy the connection string. If you don't know the database password, reset it in Project Settings → Database. Nothing in the game uses that password.
2. Put the `supabase/backup` folder on your computer (it has `backup.ps1`, `restore.ps1`, `acl-export.sql` and `fingerprint.sql`). In PowerShell, in that folder, run `powershell -ExecutionPolicy Bypass -File backup.ps1`. Paste the connection string, then type the password (hidden).
3. It writes `spellbound-backup-<date>/` next to the script and lists the rows per table. Copy that folder somewhere else as well (USB drive or cloud storage). It contains player data and sign-in emails, so keep it private.

**Which recovery for which problem**

| Problem | Recovery | Time |
|---|---|---|
| The migration fails while it runs | Nothing to do: it is one transaction, so nothing changed | none |
| The migration ran, but the game misbehaves | `supabase-rollback-v1.5.0.sql` (a compatibility rollback: keeps data and device keys), then revert the GitHub release | minutes |
| Data is damaged or the project is lost | Restore the backup into a **new** Supabase project (below) | about an hour |

Supabase documents restoring a dump into a new project only. Don't restore over the live project.

**Restoring into a new project**
1. Create a new Supabase project (Free plan allows two).
2. Run `powershell -ExecutionPolicy Bypass -File restore.ps1 -Backup <the spellbound-backup-... folder>` and give it the new project's Session pooler string and password. It refuses a project that already has tables. It skips the dump's statements about the `public` schema itself and the default privileges of Supabase's own roles, which every new project already has. It restores in one transaction (all or nothing), turns on pg_cron and recreates the maintenance schedule if the backup has v1.5.0, then compares the result with the backup's fingerprint and says whether every item matches.
3. In the new project, redo what a backup doesn't hold:
   - Authentication → Sign In / Providers → Email: Confirm email on, email OTP length 6, expiry 600 seconds, secure email change on.
   - Authentication → Emails → SMTP: host `smtp.resend.com`, port 465, user `resend`, password = the Resend API key, sender `play@mail.cicciari.com`, name Spellbound Chess. The two templates ("Magic link or OTP", "Confirm sign up") have the subject `Your Spellbound Chess code: {{ .Token }}` and a body showing the code.
   - Edge Functions: deploy `friend`, `puzzle` and `submit-game` from `supabase/functions/`. Set the secret `SPELLBOUND_PUBLIC_KEY` to the new project's publishable key (otherwise they use the old one), and `SPELLBOUND_PUZZLES_URL` only if the puzzle file moved.
   - `config.js`: `supabaseUrl` and `supabaseAnonKey` (the new publishable key). Publish it through GitHub.
4. Run `supabase-verify-v1.5.0.sql` in the new project (for a v1.5.0 backup), and play a game.

## Deploying v1.5.0

Production stays unchanged until step 6. Stop at any step that doesn't pass, and report what you saw.

1. **Backup** (see "Backup and restore"). Run `backup.ps1` from your Downloads folder, so the backup lands there and Claude can read it.
2. **Rehearse the restore** in a temporary second Supabase project (Free plan allows two). Create it (any name, same region), run `restore.ps1` against it and check that it reports every item as matching. This is the only test of the backup on real Supabase. Then delete the temporary project (Project Settings → General → Delete project). Go on only if the restore matched.
3. **Snapshot (optional):** run `supabase-snapshot-before-v1.5.0.sql` in the SQL editor of the live project.
4. **Note the starting point:** `select count(*) from players;` (it was 3).
5. **Check nothing changed since the backup:** no one has played since step 1, or make a new backup.
6. **Migrate:** run `supabase-update-v1.5.0.sql` in the SQL editor. It is one transaction: if it fails, nothing changed (stop and report the error). It also turns on pg_cron and schedules the hourly maintenance.
7. **Verify:** run `supabase-verify-v1.5.0.sql`. Every row must say PASS, and the player count must match step 4. If something fails, run `supabase-rollback-v1.5.0.sql` and stop.
8. **The old game still works:** on the live site (still v1.4.1), play a rated game and check that it saves (leaderboard) and that runes are earned.
9. **Release:** mark the pull request ready and merge it. GitHub Pages updates in a minute or two. Open https://luigicicciari.github.io/spellbound-chess/config.js and check it says `appVersion: '1.5.0'`, then hard-refresh the game. Guests see no change (accounts are hidden).
10. **Hidden-launch checks** with `?accounts=1` and a disposable email: sign in (you type the code), save a guest player, open it on a second device, sign that device out and check it can no longer save, try the same inside the Tableau embed, then delete the test account. Afterwards, `feedback` has no `maintenance` item and `admin_maintenance_status()` shows a run in the last two hours.
11. **First week:** do the weekly check (Maintainer notes) every day.

**If something goes wrong after step 6:** the game misbehaves → `supabase-rollback-v1.5.0.sql`, then revert the merge. Data damaged → restore the step-1 backup into a new project ("Backup and restore").

## Tableau Public

In Tableau Desktop Public Edition, make a dashboard at a fixed size of 1500 × 1060 (phone layout: fit width, height 1450), add a **Web Page** object that fills it, and point it at the Play link above. Then publish to Tableau Public.

## License

This game is released under the GNU General Public License v3 because it includes Stockfish (GPLv3).

## Credits

Piece designs, code and sounds are original. Daily puzzles come from the Lichess puzzle database, released into the public domain by Lichess. Stockfish © the Stockfish developers; Stockfish.js © Chess.com, LLC (GPLv3). Title font: [Cinzel](https://fonts.google.com/specimen/Cinzel) (SIL Open Font License), from Google Fonts.

## Notifications (v1.12.0)

Optional phone and computer notifications, off until the player turns them on:
- **Your move & challenges**: a friend challenged you, accepted your challenge, moved (only after you've been away 3 minutes, so a live back-and-forth doesn't buzz), or the game ended.
- **Streak reminder (6 pm)**: once a day at 6 pm your time, only with a streak of 2+ days and today's puzzle not done.
- Where: Settings → Notifications (each kind can be switched on its own), and a one-time ask in Friends once you have a friend game ("Not now" or turning it off stops the ask). On iPhone they work only from the Home Screen app (iOS 16.4+), and Settings says so.
- How: the browser's standard Web Push. The database queues messages (`push_outbox`, filled by a trigger on friend games and a 10-minute `pg_cron` job) and nudges the `push` Edge Function, which encrypts and sends them with the VAPID keys (kept as Edge Function secrets, never in this repo). Only push services from Google, Mozilla, Apple and Microsoft are accepted; a phone that's gone is forgotten; at most 5 devices per player.
- Database: `supabase-update-v1.12.0.sql` (new tables `push_subs`, `push_outbox`, `push_config`; turns on `pg_net`). Checks: `supabase-verify-v1.12.0.sql`; undo: `supabase-rollback-v1.12.0.sql`.
- Tests: `tests/push/push_v1120.py` (database + sending, with an independent decryption check) and `tests/push/push_ui_v1120.py` (the game screens).

## Polish and a per-network sign-up limit (v1.12.1)

- **Per-network limit on new players:** at most 10 new players an hour and 30 a day from one network, so one script can no longer use up the site-wide brake (30 a minute, 1,000 a day) and stop everyone else from joining. Existing players are never limited. The address comes from Cloudflare's `cf-connecting-ip` header (the visitor can't fake it), or, for players created through the `friend`, `puzzle` and `submit-game` Edge Functions, from the `x-sb-client` header those functions add, trusted only on their own (service role) calls. IPv6 counts per /64. Only a salted hash is kept, for 2 days (`new_player_nets`). Database: `supabase-update-v1.12.1.sql` (+ verify, rollback); the three Edge Functions need redeploying. Test: `tests/security/new_player_limit_v1121.py`.
- **Plain words:** "At risk" instead of "Danger", "mistakes" instead of "slips" in puzzles, "Copy moves" instead of "Copy PGN", embers shown as streak savers, Stockfish introduced as the chess engine, "You play White, the pale army".
- **Screens:** an unnamed player's Progress card says what a name gets them, with a Pick a name button; 44 px header buttons on a sideways phone; "⇅ Flip" in the phone's More sheet; "New game" no longer breaks onto two lines on desktop.
- **Privacy page:** now covers invites, notifications and the per-network limit.
- Test: `tests/ui/polish_v1121.py`.

## The Android app, and its notifications (v1.13.0)

- **The app** (`app/`): Capacitor 7 around the website's own files (copied by `app/scripts/copy-web.sh`, nothing rebuilt), app ID `studio.spicyflamingo.spellbound`. In the app: the phone's Back button closes what's open and then sends the app to the background; native haptics; dark status bar; no service worker (the files are on the phone); the phone layout. `native.js` does all of this and nothing on the website.
- **Credits & licence** (`credits.html`, linked from How to play): GPL-3.0 with the source link, Stockfish (GPL-3.0), three.js (MIT), the Lichess puzzle database (CC0).
- **Notifications in the app** go through Firebase Cloud Messaging: the app registers with Firebase and calls `push_subscribe_app`; the `push` Edge Function sends app phones through Firebase's HTTP v1 API (signing in with the `FCM_SERVICE_ACCOUNT` secret) and browsers through Web Push as before. A tapped notification opens its game. Database: `supabase-update-v1.13.0.sql` (+ verify, rollback). The app's `google-services.json` comes from the `GOOGLE_SERVICES_JSON` GitHub secret at build time, never the repo.
- **Build and check**: `.github/workflows/android.yml`, started by hand (Actions → Android app → Run workflow). Builds a debug APK and runs `app/test/android_smoke.mjs` on an emulated Pixel (Android 14): opening, phone layout, 3D board after Play, Stockfish, Back button, credits, notifications permission and Firebase address.
- **Website fix found by the app check**: after the welcome card closes, the 3D board's drawing size is set again (Android's web view could keep a black board).
- Tests: `tests/push/push_app_v1130.py` (app subscribe, Firebase sign-in checked with the service account's public key, sending, a removed app forgotten).
