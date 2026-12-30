# Requirements

One line per requirement. When two conflict, the newest one wins.

**Status:** `missing`, `building`, `built` (code exists; what is left to prove is named, and most of it needs the live site), `verified` (the reviewer saw it work), `needs owner` (blocked on a step only the owner can take). A section number, such as R4, is that section of [RELEASE.md](RELEASE.md), where the remaining step is written out.
**Proof** says what was seen. "Mutation" means the code was broken on purpose and a test failed. Numbers from real logs are never written here.

## A. Local app

| ID | Requirement | Status | Proof |
| --- | --- | --- | --- |
| A1 | One command builds a deck from the logs cmux already has, with no setup | verified | `scripts/new_user_test.sh`: built wheel, clean environment, home folder with a space |
| A2 | Python 3.9+, standard library only | verified | 212 tests pass on 3.9 and 3.15; nothing outside the standard library is imported |
| A3 | `install` explains, asks, then starts two independent launchd jobs | verified | New-user test with real launchd and separate labels; asking first is covered by `test_install_asks_first` |
| A4 | `install` from a temporary uvx copy is refused, with instructions | verified | New-user test |
| A5 | Event stream loses and repeats nothing when killed, restarted or gapped | verified | Real launchd: killed 24 times with a live socket, plus a cmux restart. Nothing repeated; the only events missing had left cmux's own log, and each such gap was recorded. An event from a wrong clock no longer hides a later gap (tests) |
| A6 | If the socket refuses access, follow cmux's log on disk | verified | Real launchd, socket refused: 540 of 540 events through 3 kills, a rotation and a half-written line |
| A7 | 45 s workspace poller; writes only changes; a missed stretch reads as asleep | verified | Real launchd: no write on unchanged checks, one on a new workspace, a 200 s stop logged as asleep from the last check. A check that cmux doesn't answer is no change either, and a write that fails is tried again (tests) |
| A8 | Daily backup of hook sessions and transcript token counts before they are pruned | verified | Sources deleted afterwards, and the token total was still right |
| A9 | Logs archive per local year | verified | Events of 2025, one of them late, went to their own file; both years build |
| A10 | Sleep and away time are never focus; agents working alone are never the user | verified | An overnight run matched a hand calculation. Focus ends at the last input before the user left or the Mac slept, not at the check that noticed. Messages nobody typed don't count as the user (tests; removing either fails them). Naps are told apart from the poller being off. Proven on a real sleep on 29 December: with the lid closed from 16:16 to 16:54, no time counted as the user's. A clock that was wrong for a while costs only that while, also in rows saved before the fix (tests, which fail without it) |
| A11 | Cards: workspaces, peak open, focus, longest block, heatmap, busiest day, switches, prompts, agents, most agents at once, tokens, top projects, personality | verified | Every card viewed at 1440x900 and 390x844 in the sample deck; the real deck rendered at both sizes with no overflow or errors. Prompts leave out automatic messages: agent reports, background notices and messages from other sessions |
| A12 | Extra cards from the council: agent hours, longest run, elsewhere, tools and subagents, streak, Claude models | verified | Same |
| A13 | Card: approvals and denials, with median response time | built | Counts and median match a hand calculation on invented events. No real decision seen in any log yet. The card and the README say that only decisions cmux logged are counted. Left: one real answer in cmux's Feed (R0) |
| A14 | Card: time agents waited on the user | verified | Card viewed; hand-worked tests; runs on real logs. Waits cut off by an agent restarting count as unknown. A wait that touches the inside of a hole in the log is unknown too (tests) |
| A15 | Card: most neglected workspace | verified | Card viewed; hand-worked tests; runs on real logs. Never claims a workspace that wasn't seen again. Nor does it count a hole in the log, recorded or not (tests) |
| A16 | Cards without enough data are skipped; the real date range is shown; numbers are never invented | verified | A log with one prompt shows no focus, switch, token or request card, and the right range. Dates from a wrong clock in the future are ignored (tests). A hole shows in every period it reaches into, including the one left by a collector that was turned off (tests). What claims a habit or a favourite has a minimum: see A30 |
| A17 | Three headline stats match a separate count from the raw logs | verified | Prompts, workspaces and tool calls matched an independent script exactly on 29 Dec, without the automatic messages. After that day's last fixes the deck counts two prompts fewer, both automatic messages that an older collector had saved without saying so |
| A18 | `--year`, `--month`, `--demo`, `--with-zsh`, `--hide-names` | verified | Each option checked against a hand calculation, including the edge of a year. A month that hasn't started yet means last year's. Before a command such as `share` they are refused, so `--demo share` can't send real numbers |
| A19 | `status`, `doctor` (no personal data), `uninstall`, `uninstall --purge` | verified | New-user test |
| A20 | Every card saves as a 1080x1920 PNG, names hidden by default | verified | All 22 cards exported in Chrome and WebKit; both cards with names hide them by default and show them only when ticked. Custom agent names are hidden the same way, checked in Chrome at both sizes. **Copy image**: see A31 |
| A21 | One 1080x1350 summary image | verified | Exported in both engines |
| A22 | Works offline; the deck makes no network request; no telemetry | verified | Browser recorded no request; only `share` and `unshare` may use the internet, proven by a test that runs every other command under a watch |
| A23 | Never writes to `~/.cmuxterm` or a Claude folder, or changes the socket mode | verified | Checksums of cmux's folder, the Claude folder and cmux's settings were unchanged after 47 commands |
| A24 | No prompt text, command arguments or file contents are saved | verified | Allowlist in `sanitize.py`; new-user test searches for a planted prompt; mutation caught |
| A25 | Data folder 700, files 600 | verified | New-user test; tests, also for a folder that was there before |
| A26 | Clear errors with a next step, no stack traces: no cmux, no logs, one day, huge history | verified | No cmux, empty, damaged, unreadable and wrongly typed logs all handled (tests). One million invented events (562 MB) took 13 s and at most 670 MB (29 Dec, twice). A lone surrogate in a log no longer stops the deck (tests, which fail without the fix). So does a line nested thousands deep |
| A27 | Tests for duplicates, half-written lines, restarts, gaps, sleep, time zones, no Claude Code, empty logs | verified | Independent check found 4 gaps in the tests; all closed. 20 of 20 further deliberate breaks caught. A second review's gaps are closed too, each with a test that fails without its code. So are the latest review's: 10 new tests fail on the code from before its fixes |
| A28 | Works for any agent cmux reports | built | Six agents counted correctly in invented logs, one of them unknown. Only one agent seen in real logs. Left: one message to an agent other than Claude (R0) |
| A29 | Keyboard, click and swipe navigation; reduced motion | verified | Arrow keys, taps, swipes both ways and reduced motion driven in Chrome. Swiping was broken on touch screens; fixed |
| A30 | Every habit, favourite, streak and personality claim has a minimum of evidence. Below it the card is left out or states the plain count | verified | The minimums are in the README and hold in the code, the deck, the upload and the site. 39 cases at and just below each one, and decks from 1, 12 and 300 events and from one day read card by card. 47 deliberate breaks caught, one of them only after a test was added |
| A31 | **Copy image** puts the same picture on the clipboard as **Save image**, with names hidden the same way, and says so when the browser refuses | verified | Chrome and WebKit, 1440 and 390, on the sample deck and on a share page: every copy is the saved picture. By keyboard, twice, refused, and with no clipboard. Not tried in the Safari app itself |
| A32 | A build ends by saying what to do next: save a card, or `share`, which asks first. Never after `--demo` or a failure, and always a command the reader has, also under `uvx` | verified | Real `uvx` run in a real terminal; tests, which fail when a line is added or a command is wrong |

## B. Share links

| ID | Requirement | Status | Proof |
| --- | --- | --- | --- |
| B1 | `share` prints the exact JSON, asks, uploads, returns a short link; no account | verified | 28 Dec, independent review: the real CLI against the built website on a throwaway Postgres. Printed JSON, request and stored row were identical. Live, 29 Dec: the real CLI, invented logs, no account |
| B2 | Nothing uploads without `share` and a yes | verified | Any answer but yes sends nothing; every other command is run in a Python that stops at any internet use (tests) |
| B3 | Upload is built from an allowlist: numbers, date range, agent types, personality, schema version | verified | Built from one list of allowed numbers. 781 invented histories through the real code were all accepted unchanged, and the site refuses any other field |
| B4 | Never sends workspace, project or folder names, prompts, commands or raw events | verified | A marker planted 142 times in names, folders, prompts, commands and transcripts appeared in none of 11 real requests or replies, nor in the server log |
| B5 | Heatmap is off by default, because it reveals a daily schedule | verified | Only with `share --heatmap`, which warns that it reveals a daily schedule (tests). Seen with the real CLI against the built site: without the flag there is none in the upload or the page; with it, sent with the warning when there is a habit (12,000 events), and left out with a reason when there isn't (12, 300 and 4,000 events) |
| B6 | Sharing again updates the same link | verified | 28 Dec, independent review: the real CLI against the built website on a throwaway Postgres. Same link, one row, numbers updated, also after a lost reply. Live, 29 Dec: the same |
| B7 | `unshare` deletes it, and the link stops working | verified | 28 Dec, independent review: the real CLI against the built website on a throwaway Postgres. Row and key gone; with the database down or the cache failing, it says so and the key is kept. Live, 29 Dec: page and image both 404 straight after, and the row is gone |
| B8 | Share page is a web version of the deck, with a "Get yours" command | verified | Served from the real API: 20 cards at 1440x900 and 390x844 with no overflow, console errors or blocked content. The page source holds only what the deck shows. A request that isn't a visit can no longer leave an empty page in its place (tests; removing the check fails them). Live, 29 Dec: every card stepped through at both sizes, no overflow or errors. Requests that are not visits, sent first to a link nobody had opened, got a 405 and left the page alone |
| B9 | Each share has its own preview image for X, iMessage and Discord | built | 1200x630 PNG with personality, up to four numbers and dates; viewed again in the new design in 28 cases: every personality and none; one number, none, and the largest values. The same protection as the page (tests). Not tried in X, iMessage or Discord yet. The live image is right. Left: paste a link in each (R4) |
| B10 | Share pages are noindex | verified | Header and tag on every share page (tests) |
| B11 | Visited share pages load when the database is down; delete clears the cache | built | Visited page and image load with the database down, also after the recheck time and a rebuild; both are gone after a delete (tests). A link nobody had visited says to try later, with a 503 that is never stored (tests). Seen again in the new design with four sizes of deck. Left: Vercel's own cache and error page (R4) |

## C. Leaderboard

| ID | Requirement | Status | Proof |
| --- | --- | --- | --- |
| C1 | Opt-in, through a one-time claim link and GitHub sign-in | built | The whole path runs through the built site against a stand-in for Supabase and GitHub: share, sign in, look, claim (tests, and in Chrome at both sizes). The GitHub app is set up in Supabase: its sign-in address carries a real client id. The secret is unproven until a real sign-in. Left: a real sign-in (R4) |
| C2 | Shows only the GitHub username and avatar | built | Public and friend boards show the username, picture, numbers and dates, and no links or email addresses. Only a board's owner gets the other members' ids, to remove them (tests). Left: the live site (R4) |
| C3 | Boards for focus time, peak workspaces, prompts and most agents at once | built | Four public boards in the built site, each ranked by its own number (tests); viewed at 1440x900 and 390x844 with no overflow or console errors. Left: the live site (R4) |
| C4 | Each board for this week and this year | built | This week, last week and this year, plus last year in January. In January `share` sends both years, so "This year" has real numbers from its first day: tested from the real CLI's upload to the board. Checked on every day around New Year and at odd week numbers (tests). Left: the live site (R4) |
| C5 | Friend boards: create, invite link, compare only with members | built | Create, invite, look, join, and compare, driven in Chrome by keyboard at both sizes. People who are not on a board get the same 404 as for a missing one (tests; removing the check fails them). Left: the live site (R4) |
| C6 | The owner can remove members; anyone can leave | built | Remove and leave, from the page and the API. Removing also cancels the invite link, so an old link does not let anyone back in (tests; removing the check fails them). Left: the live site (R4) |
| C7 | Boards are labelled "self-reported" | built | "Self-reported" and what it means, on every public and friend board (tests). Left: the live site (R4) |
| C8 | Impossible values are rejected, such as over 24 focus hours in a day | verified | The database half verified live. The API refuses impossible values, tested on both sides of every limit, and breaking each limit fails a test |
| C9 | The site owner can hide an entry | built | Database half verified live: a hidden entry stays hidden after sharing again. On the site, a hidden entry or person goes within about five minutes (tests). It lasts until the person deletes their account; someone who then signs in again starts afresh. Left: with real accounts (R4) |

## D. Backend and security

| ID | Requirement | Status | Proof |
| --- | --- | --- | --- |
| D1 | Next.js on Vercel; a new free Supabase project named `cmux-wrapped`; no other project is reused, paused or upgraded | verified | Next.js on Vercel since 29 Dec, with a new free Supabase project. No other project was touched |
| D2 | Tables: shares, profiles, leaderboard_entries, friend_boards, friend_board_members (plus rate_limits); migrations in the repo | verified | Both migrations applied to the live project with the CLI on 29 Dec; the second was read by a fresh reviewer first |
| D3 | Row Level Security on every table, no public policies; all access through the API | verified | `access.sql` passed on the live project after both migrations, and the advisor had no issues |
| D4 | New publishable and secret keys; the secret key only in Vercel; no keys in the Python package | built | Server-only module; a build check searches browser files for key names and values; the Python package has none. The secret is in Vercel as a sensitive, production-only variable. Left: turn off the legacy anon and service_role keys (R1) |
| D5 | The publishable key can't read or write any table, signed out or signed in | verified | Attacks on every table and function, signed out and signed in, all refused on the live project after both migrations |
| D6 | One user can't change another's data | built | Database half verified live, 42 of 42. Through the API: every change acts only on the signed-in person, from pages of this site only, friend boards included (tests; removing each check fails them). The live site waits for real accounts (R4). Database half live after both migrations, 63 of 63. A signed-in test user could not change their identity record, link another one or use the admin API (live, 29 Dec) |
| D7 | Unguessable link ids; delete and claim tokens stored only as hashes; claim token in the URL fragment | built | Database verified live: only SHA-256 hashes. The CLI and share API verified: no token in the database, replies or logs. The claim page moves the token out of the address bar before anything else, and no token or its hash is in any server log (tests). Left: a real claim (R4) |
| D8 | Tokens can't be reused | built | Database half verified: claims reused in sequence and at the same moment have one winner; the live suite passed on real Supabase, 42 of 42; 15 deliberate breaks caught locally. Through the API: the same claim twice, and at once from two accounts, has one winner; a used sign-in code gives no session (tests). Left: a real claim (R4). Database half live after both migrations |
| D9 | Every field validated; upload size capped; oversized, fake and extra fields rejected | verified | 16 KB cap counted while reading; every field checked. Independent review: 94 deliberate breaks, 91 caught, 2 changed nothing, 1 test gap now closed. Live, 29 Dec: an extra field, an impossible value, 20 KB and broken JSON all refused, and nothing stored |
| D10 | Rate limit by IP without storing raw IPs | verified | Stores a keyed daily hash of the address; tests. 30 writes an hour for each address. IPv6 counts by /64, and by /48 at ten times that (tests; removing it fails them). Live, 29 Dec: three requests with different made-up addresses in four headers all counted as one visitor, and only the hash is stored |
| D11 | Website users can delete their account and all their data | built | Through the built site: the sign-in, profile, link, entries, owned boards and memberships all go, the page and image are 404 at once, and nobody else's data changes. With the database failing at any step, nothing is half-done. 29 deliberate breaks caught. Both delete steps viewed at both sizes. Left: the live site (R4) |
| D12 | Plain-language privacy page | built | Page read in full against the code, friend boards included; viewed at 1440x900 and 390x844. A test fails if the API takes an upload field that the page does not name. Read in full again after the rebuild: every sentence holds. Left: the deploy of this version (R3) |
| D13 | Daily health check queries the database and alerts the owner on failure | built | `/api/health` runs several real queries and returns 200 or 503 (tests). Both schedules are written (`web/vercel.json`, `health.yml`), and the alert's command fails on a 503 and passes on a 200. The schedules running, and the email, are to prove live. Live, 29 Dec: `/api/health` answers 200, and Vercel lists the daily check. Left: the email (R3) |
| D14 | With the database unreachable, the local app works and visited links load | built | Local app: no internet used. With the database down, `unshare` keeps the key and says that the link may still be online. Visited links: see B11 |
| D15 | No prompts, commands, project names or secrets in uploads, logs, the repo or git history | verified | 29 Dec: searched every commit on every branch for home paths, emails and keys. Only invented ones, and GitHub's no-reply address. Done again later that day, also for the live keys' own values and the commit messages: nothing. And on 29 Dec at e334736: the 98 commits on all nine branches, and 6 more that only other checkouts held, in full, for ten kinds of key, emails and home paths: only invented ones. Repeat before the push (R0) |

## E. Launch

| ID | Requirement | Status | Proof |
| --- | --- | --- | --- |
| E1 | `docs/ARCHITECTURE.md`: diagrams, data flows, schema, threat model, failure cases, decisions; council on the online part only | verified | Read in full; all 6 diagrams rendered; cache and purge rules corrected in review. Items marked *to prove* are tracked in B, C and D |
| E2 | Public GitHub repo, MIT license | verified | Public since the first commit, at the owner's request. Newer commits wait for the release checklist |
| E3 | README opens with a demo GIF and the one-line command; has a privacy section | built | GIF of the sample deck (842 KB, made again with the current buttons), every card in it viewed. Left: PyPI's page (R5) |
| E4 | README and landing wording say "unless you choose to share" once `share` exists | verified | README, landing page, CONTRIBUTING, CLI help and package description read in full. Publish them only with the API live, because they describe `share` |
| E5 | CONTRIBUTING and an issue template | verified | Both present; the network and upload rules were updated for `share` |
| E6 | Changelog | verified | `CHANGELOG.md` read in full against the CLI. Add the date at release |
| E7 | CI on macOS with the oldest and newest supported Python | verified | Green on 3.9 and 3.15 for the first commit |
| E8 | PyPI release from a version tag with Trusted Publishing; name is free | built | Workflow written, never run. The name still returned 404 on PyPI on 29 Dec. Both built files pass PyPI's own check, and hold only our files, also when built next to an installed `web/node_modules`. Left: the publisher and the tag (R5) |
| E9 | Landing page: sample deck, command, leaderboard, GitHub link | verified | Now part of the website: sample deck, command, leaderboards, privacy and GitHub link. Viewed at both sizes with no overflow or console errors; only the sample deck can be framed, and only by this site (tests). Live since 29 Dec and viewed at both sizes |
| E10 | `docs/LAUNCH.md`: 20-second shot list, 3 X posts, LinkedIn, Show HN; casual, no invented numbers | verified | Read in full: shot list, 3 X posts, LinkedIn, Show HN; no invented numbers. Lines that depend on sharing or the boards are tagged, to cut if those are not live. Now with three card pictures of the sample deck, each of which says "Sample data", and the posts fit in 280 characters |
| E11 | Homebrew tap as another way to install | needs owner | After PyPI, because it installs that release. Left: R6 |
| E12 | `SECURITY.md` with a working private report route | verified | Private vulnerability reporting is on in the GitHub repo (checked 29 Dec) |
| E13 | Unofficial community project; no cmux or Spotify logos | verified | Said in the README, the CLI and the footer of the website pages. Seen on the live site |
| E14 | Stay on free plans | built | Supabase: free plan, no card on file. Vercel: check the plan and the usage at release. Left: a look at the usage page (R4) |
| E15 | One release checklist, then the owner's yes, before anything more goes public | building | `docs/RELEASE.md` is ready. The owner asked for the deployment on 29 Dec, so sections 1 and 2 are done apart from the owner's steps. The push, PyPI and posts still wait for the yes |
| E16 | Order after the yes: repo, site, PyPI, then test the published version | needs owner | Written as steps in `docs/RELEASE.md`. Waits for the yes |

## F. End-to-end checks

| ID | Requirement | Status | Proof |
| --- | --- | --- | --- |
| F1 | Built package works from try to uninstall in a clean environment | verified | `scripts/new_user_test.sh`, including launchd, `share` and `unshare` against a fake local site. Repeated 29 Dec after the fixes. On a slow CI Mac the fake site started too late, so the test's invented numbers went to the real one: that row is deleted, the script now stops instead, and an empty site address is refused (tests) |
| F2 | Live: share, open signed out, preview image, claim, join a board, join a friend board from a second account, update, unshare, delete the account | needs owner | Runs after the release yes, and needs a second GitHub account. Steps in `docs/RELEASE.md`, section 4 |
| F3 | Security tests for D5, D6, D8 and D9 | verified | D5, D6, D8 and D9: 63 of 63 on the live database after both migrations, and through the built site |
| F4 | Every page and card viewed at laptop and phone sizes, no overflow or console errors | building | Deck done. Website: 39 states of the signed-in pages and boards and ten public addresses, in the new design, each at 1440 and 390 in Chrome and in WebKit, and at 1024, 861 and 320 in Chrome: no overflow, no accessibility fault that axe finds (contrast included), no console errors but the expected ones (404s, a spent link, the test's own lost connection). Live, 29 Dec: nine public pages at both sizes, no overflow, and no errors but the 404's own. The signed-in pages are still to look at live. Left: R4 |
| F5 | `uvx cmux-wrapped` works from PyPI on a clean setup | needs owner | The PyPI account's email must be verified, then the publisher added. Left: R5 |
| F6 | A fresh reviewer who built none of it checks the code against this file | verified | 29 Dec: fresh reviewers read the local app, the website and the migrations. What they found is fixed, except two rare cases left on purpose: an automatic message ends a wait early, and a few addresses still give Next.js's own 404. The last fixes were checked by somebody who didn't write them |
| F7 | All tests pass from a clean install | verified | 30 Dec, from a clean clone: 212 Python tests on 3.9 and 3.15, 63 database and 145 website tests, the build, `new_user_test.sh` with launchd, and `npm audit` with nothing found. Repeat on the commit that is released |

## Later (ideas, not being built)

- Badges and month-by-month comparisons
- A double-click Mac app (needs a paid Apple account)
- A dashboard on top of `stats.json`
