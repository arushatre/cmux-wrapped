# Architecture

cmux Wrapped is a local command-line tool with an optional website. The tool builds a recap deck from logs cmux already keeps, and works fully offline. The website exists only for people who run `cmux-wrapped share` and say yes.

**Status.** Part 1 (local app) is built. Part 2 (online) is live since 29 December 2026: the share API, share pages, preview images, caching, rate limits, health check, sign-in, claims, the account page, the public leaderboards, friend boards, and the landing, sample deck and privacy pages in `web/` are tested locally, against a stand-in for Supabase and GitHub. Signing in, claiming and the boards still have to be tried live by real people. Statements about Vercel, Supabase and GitHub limits come from the pages in [Sources](#sources), looked up on 28 December 2026. Items marked *to prove* must be shown by a test before release.

## Contents

1. [The whole system](#1-the-whole-system)
2. [Local app](#2-local-app)
3. [Online: overview](#3-online-overview)
4. [Data flows](#4-data-flows)
5. [What is uploaded](#5-what-is-uploaded)
6. [Database](#6-database)
7. [API and pages](#7-api-and-pages)
8. [Caching](#8-caching)
9. [Threat model](#9-threat-model)
10. [Failure cases](#10-failure-cases)
11. [Operations](#11-operations)
12. [Decisions](#12-decisions)
13. [What proves it works](#13-what-proves-it-works)

## 1. The whole system

```mermaid
flowchart TB
  subgraph mac["The user's Mac (works offline)"]
    logs["cmux logs<br/>~/.cmuxterm"]
    sock["cmux socket<br/>(if it allows access)"]
    tx["Claude Code transcripts"]
    coll["Collector, optional<br/>event copier + 45 s poller"]
    store["~/.cmux-wrapped<br/>*.jsonl, private"]
    agg["aggregate.py"]
    stats["stats.json"]
    deck["deck.html + PNGs"]
    share["share: preview, then ask"]
    logs --> coll
    sock --> coll
    tx --> coll
    coll --> store
    logs --> agg
    tx --> agg
    store --> agg
    agg --> stats --> deck
    agg --> share
  end
  subgraph vercel["Vercel (one Next.js app)"]
    api["API routes<br/>every write goes through here"]
    pages["Share page, preview image, boards"]
    cache[("Page cache")]
  end
  subgraph supa["Supabase"]
    pg[("Postgres<br/>RLS on, no policies")]
    auth["Auth, GitHub only"]
  end
  share -- "allowlisted numbers, after a yes" --> api
  api -- "secret key" --> pg
  api <--> auth
  pages --> cache
  pages -- "secret key" --> pg
  api -- "clear on change or delete" --> cache
  friend["Anyone with the link"] --> cache
```

There are two trust boundaries:

- **The Mac's edge.** Only `share` and `unshare` cross it, and only with a field-by-field allowlist.
- **The API's edge.** Everything arriving there is treated as hostile, including requests from our own tool.

## 2. Local app

Python 3.9 or newer, standard library only.

| Module | Job |
| --- | --- |
| `cli.py` | Commands, prompts and messages |
| `sources.py` | Reads every log. Skips damaged and half-written lines, and removes duplicates |
| `sanitize.py` | The allowlist between cmux's logs and anything we save |
| `collect.py` | The two background jobs |
| `socketclient.py` | Talks to cmux's socket, and recognises a refusal |
| `agents.py` | Adds and removes the two LaunchAgents |
| `aggregate.py` | Turns logs into `stats.json` ([format](stats-schema.md)) |
| `deck.py`, `deck.html` | Puts `stats.json` into the built deck, one self-contained HTML file. See [the deck](#the-deck) |
| `demo.py`, `zsh.py`, `paths.py` | Sample data, optional zsh commands, private file handling |
| `online.py` | Builds the upload, and sends it for `share` and `unshare`. The only module that opens an internet connection |

### The deck

The deck is made of React components in `web/deck/`. `npm run deck`, in `web/`, builds them with Vite into `src/cmux_wrapped/deck.html`: one file of about 330 KB, with its script, styles and Geist fonts inside. `deck.py` only puts the numbers in.

- **The built file is committed**, because an install straight from GitHub never runs Node. It carries a hash of its source. A Python test fails when the source is newer, and CI rebuilds it and fails if the result differs.
- **It loads nothing.** Its policy allows its one script and one style by hash, and every request is blocked, so it works offline.
- **Saved and copied images** are drawn on a canvas by `web/deck/image.ts`, from the same cards and charts as the page. Copying hands the clipboard a promise inside the click, because Safari refuses a write that starts later.
- `cards.ts` decides which cards there are and what they say, `charts.ts` draws the charts, and `tokens.css` holds the colours, which the website uses too.

### Collecting

```mermaid
sequenceDiagram
  participant C as cmux
  participant S as Event copier
  participant P as Poller (45 s)
  participant D as ~/.cmux-wrapped
  S->>C: subscribe on the socket
  alt socket allows access
    C-->>S: live events
  else refused or cmux is closed
    S->>C: follow the log on disk, read-only
  end
  S->>D: events.jsonl, text removed
  P->>C: list open workspaces, if allowed
  P->>D: workspaces.jsonl: present, away or asleep
  P->>D: sessions.jsonl, once a day
```

- **Duplicates:** each event is checked against the ids already on file, so being killed or restarted neither loses nor repeats one.
- **Gaps:** if cmux's log starts after our newest event, the lost stretch goes in `gaps.jsonl` and the deck says so.
- **Short-lived sources:** once a day the poller saves each session's agent, dates and token counts, before hook sessions (about 7 days) and Claude Code transcripts (about 30) are pruned. It never copies transcript text.
- **Being there:** focus needs a cmux window in front *and* a person present. The poller reads macOS idle time. Sleep and away time never count. For time the poller didn't watch, `HUMAN` in `aggregate.py` lists the events taken as a person. Agent hooks, notifications and the reordering they cause aren't on it. A script that opens, closes or switches tabs, panes or workspaces logs the same events as a person, so there it can count as focus.

### Files in `~/.cmux-wrapped`

The folder is readable only by its owner.

| File | Holds |
| --- | --- |
| `events*.jsonl` | cmux events, without text, but with full folder paths, the length of each prompt, and whether a request was approved or denied; one archive per year |
| `workspaces*.jsonl` | Open workspaces with their names and folders, and present, away or asleep (`slept: true` when the Mac really slept, and the poller wasn't just off). Away and asleep rows also have `touched`, the time of the last input |
| `sessions*.jsonl` | Agent sessions: agent, workspace, folder, first and last time, and the model, day and token counts of each message |
| `gaps.jsonl`, `cursor.json`, `poller-state.json` | Bookkeeping: missing stretches, how far the copier got, and when the poller last ran and last saw input |
| `stats.json`, `deck*.html` | The latest output |
| `share.json` | The edit token for the user's link |

## 3. Online: overview

One Next.js app in `web/`, on Vercel's free plan, with one Supabase project on its free plan.

- The browser never talks to Supabase's database, and never receives a Supabase key.
- The Python package contains no keys. It knows only the website's address.
- The share page and `/demo` are the package's own `deck.html`, so there is one deck to maintain. `web/scripts/copy-deck.mjs` copies it before every build, with the sample deck and its picture from `docs/`. That reads from outside `web/`, so on Vercel the setting "Include source files outside of the Root Directory in the Build Step" must be on. `web/fonts/*.ttf` are the same fonts in the format that the preview image needs.
- The boards sit behind a `BOARDS_ENABLED` setting, so a problem there can be switched off without touching share links. While it is off, `PUT /api/shares/{id}` leaves out `claim_url`, and the claim, join and board pages and their API answer 404. Signing in and out and `/account` always work, so nobody is locked out of deleting their data.
- Every page is drawn by React, from the shared pieces in `web/components/`, in one of three ways:
  - **`/` and `/privacy` are a `page.tsx`.** Next.js puts inline scripts in those, so each visit gets its own nonce, and they are made for each visit.
  - **The leaderboards, `/boards`, `/account`, `/claim`, `/join` and the 404 page are route handlers** that draw React components through `components/reply.tsx`. A `page.tsx` can't answer 503 when the database is down, and its 404 is blank without JavaScript. These load no React in the browser. Their buttons are one small script, built from `web/client/` into `public/page.js`.
  - **The share page and `/demo` are the built deck,** with a policy that allows exactly its script and styles, by hash.
- `web/proxy.ts` is the only place that sets a Content Security Policy. No page allows `'unsafe-inline'`. `/demo` is the only page that may be framed, and only by this site: the landing page shows it.
- `copy-deck.mjs` also makes the stylesheet, `public/look.css`, with Tailwind. The files it makes are not committed.
- The landing page offers the leaderboards only if `BOARDS_ENABLED` is on. Vercel needs a new deployment for a changed setting.

### Three kinds of secret link

| Token | Who makes it | Where it lives | Proves | Ends |
| --- | --- | --- | --- | --- |
| Edit token | The CLI, 32 random bytes | `share.json`, private | "This link is mine to change or delete" | When the link is deleted |
| Claim token | The API, 32 random bytes | URL fragment, shown once | "Attach this link to my GitHub account" | First use, a newer claim link, or 1 hour |
| Invite token | The API, 32 random bytes | URL fragment, shown once | "I was invited to this board" | When the owner makes a new one or removes a member |

The database holds only SHA-256 hashes of them. Plain SHA-256 is enough because the tokens are long and random, unlike passwords. Browsers don't send URL fragments to servers, so claim and invite tokens stay out of request logs.

**The link id comes from the edit token:** `id = base64url(sha256("cmux-wrapped-id:" + token))[:12]`, which is 72 bits. The CLI saves the token *before* sending. That gives three things:

- If the reply is lost, running `share` again reaches the same link. No orphan is left that nobody can delete.
- Creating and updating are one idempotent request.
- Nobody can simply choose a rude or misleading id.

## 4. Data flows

### Share, and share again

```mermaid
sequenceDiagram
  actor U as User
  participant C as CLI
  participant A as API
  participant D as Postgres
  participant K as Page cache
  U->>C: cmux-wrapped share
  C->>C: build stats, keep allowlisted fields
  C->>U: print the exact JSON, ask [y/N]
  U->>C: y
  C->>C: save the edit token (first time only)
  C->>A: PUT /api/shares/{id}, Bearer edit token
  A->>A: size, rate limit, id matches token, every field
  A->>D: insert, or update if the token hash matches
  A->>K: clear the page and image
  A-->>C: link, plus a claim link if unclaimed
  C->>U: print both
```

The prompt also says that anyone with the link can see it, that `unshare` deletes it, and that chat apps and social sites may keep their own copy of the preview image.

### Unshare

```mermaid
sequenceDiagram
  participant C as CLI
  participant A as API
  participant D as Postgres
  participant K as Page cache
  C->>A: DELETE /api/shares/{id}, Bearer edit token
  A->>D: delete the row (board entries go with it)
  A->>K: clear the page and image
  alt both worked
    A-->>C: 204
    C->>C: delete share.json, print "Deleted"
  else anything failed
    A-->>C: error
    C->>C: keep share.json, say it may still be online, suggest retrying
  end
```

The row goes first. If the cache were cleared first, a visit in between would cache the page again. Deleting an id that is already gone clears the cache again and succeeds, so a retry is always safe.

### Claim and join

```mermaid
sequenceDiagram
  actor U as User
  participant B as Browser
  participant A as API
  participant S as Supabase Auth
  participant D as Postgres
  U->>B: open the claim link
  B->>B: move the token to sessionStorage, clear the address bar
  B->>A: POST /auth/github
  A-->>B: JSON with Supabase's address, and the PKCE verifier in an HttpOnly cookie
  B->>S: go there and sign in with GitHub
  S-->>B: back to /auth/callback, with a code
  B->>A: GET /auth/callback
  A->>S: trade the code and verifier for an access token, read the GitHub identity
  A->>D: save_profile()
  A-->>B: the access token in an HttpOnly cookie, on to /claim
  B->>A: POST /api/claim/preview
  A-->>B: these numbers, as @username
  U->>B: confirm, and optionally tick "Show me on the public boards"
  B->>A: POST /api/claim
  A->>D: claim_share(): one transaction
  D->>D: check hash and expiry, burn the token, attach, add entries
```

- `POST /auth/github` answers with JSON, not a redirect, because the policy's `form-action 'self'` blocks forms that lead to other sites.
- A session lasts an hour. No refresh token is kept, so after that it takes one click to sign in again.
- The confirmation screen shows both the numbers and the GitHub name. This guards against someone sending you *their* claim link to put your name on their numbers.
- The public tick starts empty. Friend boards work without it.
- If the profile already has a link from another Mac, the screen says the new one will replace it on the boards. The old link stays online, unattached.

### Friend boards

A board has no custom name, because that would be free text to moderate. It is shown as "@octocat's board", with a number if there are several.

- The owner creates a board on `/account` and gets an invite link, which is shown once. They can make a new one at any time, and the old one stops working.
- Opening the link offers GitHub sign-in, then shows whose board it is, how many are on it and what they will see, and asks before joining. Someone who is on it already just gets a link to it.
- It ranks its members like a public board, by the same periods and numbers, whether or not they are listed publicly. Members without a number come last, without a rank. So does anyone the site owner has hidden: they stay on the board, without a number.
- Only members can see a board. For anyone else signed in, it gives the same 404 as a board that doesn't exist. Signed out, every well-formed address gives the same page, which asks them to sign in and leads to `/account`, where their boards are listed.
- Only the owner's page holds other members' internal ids, which the remove button needs.
- The owner can remove members. That also cancels the invite link, so a removed person can't walk back in.
- Anyone can leave. An owner who wants out deletes the board.

### Delete account

A button on `/account` lists what goes, then asks. The API notes the user's link id, then deletes the auth user. Foreign keys remove the profile, link, entries, owned boards and memberships. Then it clears the cached page, image and boards, and the session cookie. Boards owned by other people simply lose that member. A user who is already gone counts as deleted.

"Delete my link" does the same for the link alone: the row first, then the cache. The profile and friend boards stay.

If the change is saved but the cache can't be cleared, the API answers 424 with a sentence saying so, and the page shows what is done and what may linger. All of this works with `BOARDS_ENABLED` off.

A link that was replaced by another Mac's is no longer attached to the account, so this doesn't delete it. The screen says so; `unshare` on that Mac does.

## 5. What is uploaded

`online.py` builds the upload field by field, and the API refuses any field it doesn't know. Both lists are tested against one shared example, [`tests/share-example.json`](../tests/share-example.json), which holds every field.

```json
{
  "schema_version": 1,
  "deck": {
    "range": { "from": "2026-11-24", "to": "2026-12-28" },
    "ranges": { "events": { "from": "2026-12-20", "to": "2026-12-28" }, "prompts": { "from": "2026-11-24", "to": "2026-12-28" },
                "tokens": { "from": "2026-12-01", "to": "2026-12-28" } },
    "personality": "night-shift",
    "agents": ["claude", "codex"],
    "stats": { "focus_seconds": 18000, "prompts": 412, "peak_workspaces": 9 }
  },
  "periods": [
    { "key": "week:2026-W53", "from": "2026-12-28", "to": "2026-12-28",
      "focus_seconds": 7200, "prompts": 61, "peak_workspaces": 6, "agents_at_once": 3 }
  ]
}
```

(Invented numbers. `stats` is shortened here.)

| Field | Rule |
| --- | --- |
| `schema_version` | A version the API knows. Otherwise: "Update cmux-wrapped". It is the upload's own version, not that of `stats.json` |
| `deck` | One year: the one the local deck shows by default, so last year through January |
| `deck.range` | The days any number in the deck covers. Two real dates, in order, not in the future (one day of slack for time zones) |
| `deck.ranges` | The dates each group of numbers covers, inside `range`. A group with no data is left out. Prompt history often reaches back further than the event log, so one range would overstate the rest. Which numbers belong to which group is below |
| `deck.personality` | One of the built-in keys. The name and text come from our own code. Left out when there was too little activity to name one; the page and its preview image then claim none |
| `deck.agents` | Known agent types only, most sessions first; empty if none were seen. Anything else becomes one `other` on the Mac, and the API refuses any other name |
| `deck.stats` | Numbers, each with a name on the list below and an upper limit |
| `deck.heatmap` | Only with `--heatmap`, 7 x 24 whole numbers, Monday first. Off by default because it reveals a daily schedule, and left out by the Mac when there is too little activity to show a habit. The numbers are seconds of focus if `focus_seconds` is 3,600 or more, or if there are no `prompts`; otherwise they are prompts |
| `periods` | At most 3, in this order: this week, last week, and the deck's year. In January, when the deck is last year's, a fourth: this year so far. Each has a `key`, and `from` and `to`, the days its numbers really cover. A period with none of the four board numbers is left out |

**Every number.** Whole numbers, except `median_answer_seconds`, which has one decimal. One that isn't known is left out, which is not the same as zero. `waited_seconds` is also left out if it rests on a single request, because the card needs two.

| Dates from | Fields in `deck.stats` |
| --- | --- |
| `ranges.events` | `workspaces`, `tabs`, `panes`, `peak_workspaces`, `switches`, `focus_seconds`, `focus_days`, `longest_block_seconds`, `neglected_seconds`, `agent_seconds`, `agent_runs`, `agents_at_once`, `longest_run_seconds`, `unattended_seconds`, `tool_calls`, `subagents` |
| `ranges.prompts` | `prompts`, `prompt_days`, `streak_days`, `requests`, `answered`, `median_answer_seconds`, `approved`, `denied`, `waited_seconds` |
| `ranges.tokens` | `output_tokens`, `cache_read_tokens` |
| `range` | `projects` (how many), `sessions` |

Each period can hold `focus_seconds`, `prompts`, `peak_workspaces` and `agents_at_once`.

**Never uploaded:** names of workspaces, projects, folders, commands or custom tools; prompts; raw events; times of day (unless `--heatmap`); day-by-day history; model names; anything from zsh.

### Limits that catch impossible values

- Focus can't exceed the time that has passed in its period, so a full day has at most 24 hours. There is slack for time zones and daylight saving.
- The longest block can't exceed total focus. Answered requests can't exceed requests.
- Prompts are capped at 5,000 for each day covered. Workspaces open at once and agents at once are capped at 1,000 each.
- The whole request can be at most 16 KB, measured while reading, not from its header.

These stop absurd values, not plausible lies. Every board says "Self-reported".

### Weeks, years and time zones

- Weeks are ISO weeks, Monday to Sunday, keyed by the **ISO year** (`week:2026-W53`). Years are keyed by the **calendar year** (`year:2026`). Neither is ever worked out from the other: ISO week 53 of 2026 runs from 28 December to 3 January, so it belongs to two calendar years.
- The Mac works out keys from the user's local date, like every other stat. The API accepts this week and last week as seen from any time zone.
- Last week is included in each upload, so sharing on a Monday completes last week's board.
- Through 31 January, uploads hold last year's total and this year's, so both boards have real numbers from 1 January. Someone whose logs begin in January has a deck of this year, and sends that year once. The API accepts last year's until then, and the public boards offer "Last year" before "This year". Outside January, last year's board is a 404. This matches the deck, which also shows last year in January.
- The public boards go by the UTC date. Someone ahead of UTC can share into a week or year whose board opens a few hours later.
- Each row shows the days it covers and when it was updated. People with a longer history would otherwise look better for no visible reason.

## 6. Database

Migrations are in `supabase/migrations/`. The brief names five tables; `rate_limits` is a sixth, because serverless functions share no memory.

```mermaid
erDiagram
  auth_users ||--|| profiles : "is"
  profiles |o--o| shares : "has at most one"
  profiles ||--o{ leaderboard_entries : "has"
  shares ||--o{ leaderboard_entries : "is the source of"
  profiles ||--o{ friend_boards : "owns"
  friend_boards ||--o{ friend_board_members : "has"
  profiles ||--o{ friend_board_members : "joins as"
```

**`shares`**

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text, primary key | 12 characters |
| `edit_hash` | text | SHA-256 of the edit token |
| `payload` | jsonb | The validated upload |
| `profile_id` | uuid, unique, null | Set by a claim. Deleting the profile deletes the row |
| `claim_hash`, `claim_expires_at` | text, timestamptz, null | Cleared on use |
| `created_at`, `updated_at` | timestamptz | |

**`profiles`**

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid, primary key | References `auth.users`, on delete cascade |
| `github_id` | bigint, unique | The stable identity. The avatar address is built from it |
| `username` | text | Refreshed at each sign-in |
| `public` | boolean, default false | Listed on the public boards |
| `hidden` | boolean, default false | Set by the site owner to hide someone from public boards |

**`leaderboard_entries`**: primary key `(profile_id, period)`

| Column | Type | Notes |
| --- | --- | --- |
| `profile_id`, `share_id` | references | Both on delete cascade, so `unshare` removes every entry |
| `period` | text | `week:2026-W53` or `year:2026` |
| `from_day`, `to_day` | date | The days covered |
| `focus_seconds`, `prompts`, `peak_workspaces`, `agents_at_once` | integer, null | Null means no data, which is not zero |
| `hidden` | boolean, default false | Hides this one entry |
| `updated_at` | timestamptz | |

There is an index on `(period, metric desc)` for each metric. `top_entries` uses only its `period` part so far: it sorts everyone in the period. Replacing a link deletes the old link's entries before adding the new ones. An update never changes `hidden`, so sharing again can't bring back an entry the site owner hid. To stop someone replacing a hidden entry with a new link, hide the profile.

**The limit of hiding.** It lasts until the person deletes their account. That deletes the profile and its entries, `hidden` included, so if they sign in and claim a link again, they can be listed like anybody new. Keeping it would mean keeping the GitHub ids of deleted accounts. If it happens, hide them again.

**`friend_boards`**: `id` (12 random characters), `owner_id` (cascade), `invite_hash`, `created_at`. At most 10 per owner.

**`friend_board_members`**: primary key `(board_id, profile_id)`, both cascade, plus `joined_at`. At most 50 per board. The owner is a member.

**`rate_limits`**: primary key `(key, window_start)`, plus `count`. Holds no raw IP addresses, and the daily check deletes rows older than a day.

### Access rules

- Row Level Security is on for every table, with no policies.
- All rights on tables, sequences and functions are also revoked from `anon` and `authenticated`, including default rights for future ones. This is a second layer in case a policy is ever added by mistake.
- Multi-step changes are Postgres functions, so they happen fully or not at all: `save_share`, `claim_share`, `write_entries` (used by both), `save_profile`, `create_board`, `join_board`, `remove_member` and `hit_rate_limit`. `preview_claim`, `top_entries`, `board_name`, `my_boards`, `preview_invite` and `friend_board` only read. `friend_board` checks membership itself, and gives null to everyone else. Only the secret key's role may run them.
- `join_board` locks the board row, so two people can't take the last place.

## 7. API and pages

**For the CLI.** These use the edit token and ignore cookies.

| Request | Does |
| --- | --- |
| `PUT /api/shares/{id}` | Create or update. Returns the link, and a new claim link if unclaimed |
| `DELETE /api/shares/{id}` | Delete. Safe to repeat |

**For the website.** These use the session cookie.

| Request | Does |
| --- | --- |
| `POST /auth/github`, `GET /auth/callback`, `POST /auth/signout` | Sign-in and out. The first answers `{ "url" }`, where the page's script then goes |
| `POST /api/claim/preview`, `POST /api/claim` | Look, then attach |
| `PATCH /api/me`, `DELETE /api/me` | Change the public listing; delete the account |
| `DELETE /api/me/share` | Delete the link from the website, for a lost Mac |
| `POST /api/boards`, `DELETE /api/boards/{id}` | Create a friend board, which returns its address and its invite link, or delete one (owner) |
| `POST /api/boards/{id}/invite` | New invite link (owner); the old one stops working |
| `POST /api/boards/join/preview`, `POST /api/boards/join` | See whose board it is, then join with an invite token |
| `DELETE /api/boards/{id}/members/{profile}` | Remove someone (owner), or leave (yourself) |

**For monitoring.** `GET /api/health` needs no sign-in, runs a real database query, and returns only 200 or 503.

Errors have one shape: `{ "error": "A sentence the user can act on." }`.

| Page | Cached | Indexed by search engines |
| --- | --- | --- |
| `/` landing, `/privacy` | Never: each visit has its own nonce | Yes |
| `/demo` | At build | Yes |
| `/s/{id}` share page, and its preview image | Yes, see below | No |
| `/leaderboard` and its boards | The rows, for 5 minutes. Cleared at once when a link, listing or account changes | Yes |
| `/claim`, `/join`, `/boards/{id}` and its other periods and numbers, `/account` | Never | No |

The public boards are `/leaderboard`, which is this week's focus time, and `/leaderboard/{period}/{metric}`: `week`, `last-week`, `year` or (in January) `last-year`, and `focus`, `prompts`, `workspaces` or `agents`. Any other address under `/leaderboard` is a 404 that does no database work. `top_entries` picks the rows: people who chose to be listed, nothing hidden, no nulls or zeros, best first, equal values sharing a rank, at most 100.

A friend board is `/boards/{id}`, and `/boards/{id}/{period}/{metric}` with the same names. Changing a board that is missing or somebody else's always gets the same 404 from the API too.

Any other address on the site gets `app/[...missing]`, a 404 in the site's own look that does no database work. Next.js's own 404 page needs inline scripts, and would need a nonce at every address there could be. It still answers at a few addresses Next.js keeps for itself (`/404`, `/_error`, `/_not-found` and unknown ones under `/_next/data`).

Share pages use a `noindex` tag and header. They are not blocked in `robots.txt`, because that could also stop the crawlers that fetch link previews.

## 8. Caching

Share pages have two layers, cleared together:

- **The page and image** use Next.js Incremental Static Regeneration: built on the first visit, then served from Vercel's cache. Vercel keeps this cache per deployment, so a deploy starts it empty.
- **The validated upload** behind them is read through `unstable_cache`, tagged with the link id. Vercel documents that a new deployment can always read these entries, so pages can be rebuilt after a deploy even if the database is down. A missing row is never stored.

The public boards have only the second layer. The page is made for each visit, and its rows are read through `unstable_cache` under one tag for every board, for 5 minutes. An empty board is a real answer, so unlike a missing link it is stored. After the 5 minutes, the next visitor gets the old rows once more while new ones are read.

| Event | Result |
| --- | --- |
| Share again | The page, the image and the boards are cleared at once |
| Unshare, or delete account | The row is deleted, then the page, the image and the boards are cleared |
| Claim a link | The boards are cleared at once |
| Any share page after 1 hour | Rechecked when next visited. This catches a clear that failed |
| The database is down during a recheck | The code **throws**, so Vercel keeps the last good page and tries again up to an hour later |
| The row is confirmed gone | 404, cached as a page like any other (the missing upload itself isn't stored). This is the only case that may produce one |

The difference between "the database didn't answer" and "there is no such row" matters most here. Mixing them up would replace good pages with cached 404s.

A recheck happens in the background, so the first visitor after the hour may still see the old copy once.

Next.js stores a reply by address and ignores the method. An `OPTIONS` or `POST` that arrived when no page was stored, or after its hour, would leave its empty reply as the page. So `web/proxy.ts` runs before the cache, and answers anything but `GET` and `HEAD` under `/s/`, `/` and `/privacy` with a 405. It runs on every request except those for fonts, styles, scripts and icons. On Vercel each run counts as a function call, cached visits included; the free plan has a million a month.

**The limit of this promise.** Once a link has been visited, it loads while the database is down, including after a deploy. It stops holding if the link has just been changed, or if Vercel dropped the entry because nobody had opened it for a long time or the cache was full. It also has one gap: if a row is deleted by hand in the database, an outage during a later recheck can bring the old deck back. Check `/api/health` before deploying anyway.

A link nobody has visited can't be shown during an outage. It gets a short "try again in a few minutes" page with a 503, from `web/pages/`, the only place Next.js looks when a route handler throws. The route must throw and never return that page, because Next.js stores whatever a route returns. A leaderboard's route isn't stored, so it returns its own 503 page. Only reading the rows must throw.

*To prove:* that both the page and the image behave this way on Vercel, that Vercel shows that 503 page instead of its own, including clearing, and after a deploy made while the database is unreachable.

## 9. Threat model

**Worth protecting:** what people do on their Macs, control over their own link, the link between a GitHub account and its numbers, the secret key, and the free-plan quotas.

**Not defended against:** someone inventing plausible numbers; someone with access to the user's Mac account; a person passing on a link they were given; Vercel or Supabase being breached.

| Threat | Defence |
| --- | --- |
| Private names slip into an upload | Allowlist on the Mac, a second one on the API, the exact JSON shown before asking, and a test that plants secrets in every log field and looks for them in the upload |
| Someone reads the database with the publishable key | No policies, and no rights for its roles. Tested against every table and function |
| The secret key leaks | Only in Vercel's environment variables, and only in modules marked server-only. A check searches the built browser files for it |
| Guessing link ids | 72 random bits, plus rate limits |
| Changing or deleting someone else's link | The token must hash to the stored value, compared in constant time. The id must also match the token |
| Reusing a claim link | One transaction checks, burns and attaches. Expires in an hour |
| Tricking someone into claiming your numbers | The confirmation screen names the account and shows the numbers |
| Being tricked into claiming someone else's link anyway | They keep its edit token, so they can change those numbers under your name later. Deleting the link on `/account` ends that, and so does claiming your own. `unshare` doesn't, because it deletes only the link your own Mac made |
| Pretending to be another GitHub user | `user_metadata` is **never** used, because signed-in users can edit it. The name and id come from the GitHub identity record (shown on the live project with a test user who signed in by email: they could change `user_metadata`, not the identity record, and linking another identity is off). Sign-in is refused unless there is exactly one such record, and it is the one the profile was made with. Somebody with two such records can never sign in, not even to delete their account, so the page for a failed sign-in links to the private report form |
| Another website sending requests as you | `SameSite=Lax` cookies, plus an `Origin` check on every write that uses them |
| Stealing a session with a script | HttpOnly cookies, a strict Content Security Policy, and no user-written text on any page |
| Redirecting sign-in to a bad site | After sign-in, only a fixed list of our own paths is allowed |
| Tokens leaking through logs or referrers | Claim and invite tokens are in the fragment; `Referrer-Policy: no-referrer`; our code never logs request bodies or `Authorization` headers |
| Very large, fake or extra fields | Size limit, strict types, unknown fields refused |
| Flooding | Limits per address: 30 writes, 20 claim or join attempts and 20 finished sign-ins an hour. An IPv6 address counts by its /64, which is one home or phone, and its /48, which one person can also hold, gets ten times as many. The sign-in limit is counted before Supabase is asked, because Supabase counts sign-ins by our server's address, so one visitor could use up everyone's. Signing out has no limit. Badly formed ids do no database work, and all share one cached 404 page. Visits to made-up but well-formed ids can still use up quota; Vercel's firewall is the answer if that happens |
| Storing IP addresses | The key is an HMAC of the address (for IPv6, of its /64 and its /48) and the date, using a server secret, so it changes daily and can't be reversed without that secret. The address comes from Vercel's own header, not one a visitor can set (shown live: made-up addresses all counted as one visitor) |
| Offensive content | There is no free text. Usernames and avatars are GitHub's, and the site owner can hide anyone (see [the limit](#6-database)) |
| A session outliving its account | Every signed-in request asks Supabase whether the user still exists, rather than trusting the cookie alone |

### Personal data held

| Data | Why | Removed by |
| --- | --- | --- |
| The numbers in the upload | To show them | `unshare`, or deleting the account |
| GitHub id and username | Boards | Deleting the account |
| The email address and profile details GitHub gives Supabase at sign-in | Supabase Auth stores them. We never show or use them | Deleting the account |
| A daily-changing hash of the IP address | Rate limits | Automatically, after a day or two |

The privacy page mentions the email address, although nothing displays it, and says that Vercel and Supabase keep their own request logs. A test fails if the API accepts an upload field that the page doesn't name.

## 10. Failure cases

| What fails | What the user sees |
| --- | --- |
| No internet, or the site is down | Decks work as usual. `share` says it couldn't connect, and that running it again is safe |
| The reply to `share` is lost | Running it again updates the same link |
| The database is down or paused | Visited links and public boards load (see the [limit](#8-caching)). One that nobody has visited yet says to try later, and that reply is never stored. New links, friend boards and sign-in say to try later. `/api/health` returns 503 and the owner is alerted |
| `unshare` deletes the row but can't clear the cache | An error, not "Deleted". Retrying clears it; otherwise the hourly recheck does |
| Deleting from `/account` works but the cache can't be cleared | "Deleted, but your page may still open until the site rechecks it, on a visit an hour or more later". Nothing is left that names the link, so it can't be retried. The first visit after an hour still gets the old page and starts the recheck, which removes it |
| Supabase is down during a delete from `/account` | An error, and nothing is deleted. If only the reply was lost, the account may be gone: trying again then says "not signed in any more" |
| A page is being built while its link is deleted | The old page could be cached just after the clear. The hourly recheck removes it. A public board read at the moment of a change can keep the old rows the same way, for 5 minutes |
| `unshare` gets a 404 | It counts as a failure and the key is kept. Our API says yes for a link that is already gone, so a 404 means the API itself isn't there |
| `share.json` is lost, link claimed | Sign in and delete it from `/account` |
| `share.json` is lost, link not claimed | It can't be proven to be theirs. The privacy page explains how to ask the site owner to remove it |
| `uninstall --purge` while a link is online | It says the link will stay online with no way to delete it from this Mac, suggests `unshare` first, and asks again. With `--yes` it stops instead. Someone offline can still purge |
| An invite link is replaced, cancelled or damaged | "This invite link doesn't work any more", and to ask the board's owner for a new one |
| A board is full, or someone already owns 10 | A sentence that says so |
| The reply to creating a board is lost | The board is on `/account` after a reload, and its owner makes a new invite link there |
| An old CLI meets a newer API | Known older versions keep working. Unknown ones are told how to update |
| Two shares run at once | Same id, same token: the later one wins |
| Free-plan quota is used up | The site may stop until the quota resets. The local app is unaffected |
| The Supabase project pauses | The daily query should prevent it. If not, it can be restored from the dashboard |

## 11. Operations

### Settings, all in Vercel

| Name | Secret |
| --- | --- |
| `SUPABASE_URL` | No |
| `SUPABASE_PUBLISHABLE_KEY` (server-side sign-in only) | No, but never sent to the browser |
| `SUPABASE_SECRET_KEY` | **Yes** |
| `IP_HASH_SECRET` | **Yes** |
| `SITE_URL`, the address used in links | No |
| `BOARDS_ENABLED` | No |

In Supabase, GitHub should be the only sign-in method. Email stays on until the last live test run, whose test users sign in by email; then the owner turns it off (section 1 of [RELEASE.md](RELEASE.md)).

### Daily check

Two schedules call `/api/health`:

- **Vercel Cron** keeps the database active. The free plan allows one run a day. Supabase says a few requests a day are typically enough, so each check makes several queries. It also clears old rate-limit rows.
- **GitHub Actions** checks from outside, and fails if the reply isn't 200. GitHub should then email the owner, which depends on their notification settings (*to prove*, by making it fail once).

GitHub turns off scheduled workflows in public repositories after 60 days without activity. The cron job would keep the database awake after that, but nobody would be alerted. Re-enabling it belongs on the owner's maintenance list.

### Hiding an entry

There is no admin page. In Supabase's table editor, set `hidden` on the entry, or on the profile to hide everything they post. It shows on the second visit after 5 minutes, because the first one still gets the old rows. To take down a link, delete its row in `shares`; its page goes on the first visit after the hourly recheck.

### Release order

After the owner says yes to the release checklist: repository, website, PyPI, then a test of the published version. For the website: check health, apply migrations, deploy, run the live tests. Migrations must also work with the version still running.

## 12. Decisions

The online choices went through a four-voice council (Architect, Skeptic, Pragmatist, Critic) on 28 December 2026.

| Decision | Why | Rejected |
| --- | --- | --- |
| Only the Next.js server reaches the database | One boundary to secure and test | The earlier Edge Function draft; browser access guarded by policies |
| Boards built after links, behind a setting | All three outside voices see the link as the product and boards as extra | Launching without boards: the brief includes them |
| Each upload has separate week and year totals with explicit keys | Nothing uploads by itself, so numbers must be dated. No reset jobs | One lifetime total; working out "this week" on the server |
| Yearly board opens on last year through January | Launch is days before the year changes; an empty board helps nobody | Relabelling or carrying totals over |
| Public listing is a separate, empty tick | Joining friends isn't consent to a public list | Listing everyone who claims |
| One link per profile; a second Mac replaces the first | Adding two Macs double-counts focus and makes no sense for peaks | Sum, maximum |
| Built-in caching in two layers, with errors thrown | Survives an outage and a deploy with nothing extra to run | Page cache alone, which every deploy empties; a stored snapshot of each page |
| Sign-in handled only on the server | No key or session within reach of page scripts | Supabase's browser library |
| Two schedules for the health check | One keeps the database awake, the other alerts. The Critic's view; the Skeptic and Pragmatist wanted GitHub only, but it stops after 60 quiet days | Either alone |
| `unshare` keeps the profile and friend boards | Taking numbers down isn't leaving. Deleting the account is separate | Deleting everything at once |
| The link id comes from the edit token | A lost reply can't orphan a link, and ids can't be picked | Ids made by the server |
| React pages with a nonce per visit, and route handlers where a page needs a 503 or a readable 404 | Uses only documented Next.js features, and keeps `'unsafe-inline'` out | Experimental React without inline scripts; every page as a string of HTML, as before |
| The built deck is committed | `uvx` from GitHub never runs Node | Building it during the install |
| Friend boards have no names | The brief wants no free text to moderate | Custom names |
| Removing a member cancels the invite link | Otherwise they could rejoin at once | A block list |

**Strongest dissent:** launch only the share link and add boards around 5 January. The setting keeps that possible if the boards aren't proven in time.

**What the council changed:** claim links now expire and need confirmation, the share prompt warns about copied preview images, and the caching promise states its limit. Review then added the second cache layer.

## 13. What proves it works

| Claim | Proof |
| --- | --- |
| Nothing private is uploaded | Planted secrets in every log field never appear in the upload |
| The CLI and API agree | Both test suites use the same example file |
| The publishable key opens nothing | Every table and function tried as `anon` and as a signed-in user |
| Users can't touch each other's data | Two accounts try every write on each other's links, boards and memberships |
| Tokens work once | The same claim sent twice, and twice at the same moment |
| Bad input is refused | Too large, extra fields, wrong types, impossible values, unknown versions |
| Year change is right | Fixed dates from 27 December to 4 January, in the earliest and latest time zones |
| Links survive an outage | Visit a link, point the app at an unreachable database, wait past the recheck, visit again. Repeat with a deploy in between |
| Deleting really deletes | After `unshare`, the page and image both return 404 on the live site |
| The pages' buttons do what they say | Headless Chrome claims, joins, removes a member and deletes an account on the built app |
| The committed deck is its source | A hash in the file, checked by a test, and a rebuild in CI |
| The whole path works | Share, open signed out, preview image, claim, join, friend board from a second account, update, unshare, delete account |

## Sources

- Vercel: [Incremental Static Regeneration](https://vercel.com/docs/incremental-static-regeneration.md), [Cron Jobs usage](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Hobby plan](https://vercel.com/docs/plans/hobby), [Data Cache](https://vercel.com/docs/data-cache.md)
- Next.js: [ISR guide](https://nextjs.org/docs/app/guides/incremental-static-regeneration), [`generateStaticParams`](https://nextjs.org/docs/app/api-reference/functions/generate-static-params)
- Supabase: [API keys](https://supabase.com/docs/guides/api/api-keys), [project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [user data](https://supabase.com/docs/guides/auth/managing-user-data), [identities](https://supabase.com/docs/guides/auth/identities)
- GitHub: [disabled scheduled workflows](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)
