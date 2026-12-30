![Six cards from a sample deck of invented data, one after another: the opening card, workspaces used, a focus heatmap, time agents waited, agent time while you were elsewhere, and a personality with the main numbers](https://raw.githubusercontent.com/arushatre/cmux-wrapped/main/docs/demo.gif)

# cmux Wrapped

```
uvx git+https://github.com/arushatre/cmux-wrapped
```

A recap deck for people who live in [cmux](https://cmux.com). It reads the logs cmux already keeps, counts things, and opens a deck of full-screen cards you can click through and save as images. Everything runs on your Mac, and nothing leaves it unless you choose to share.

You need macOS, cmux and [uv](https://docs.astral.sh/uv/getting-started/installation/). Python 3.9 or newer is used, and there are no other dependencies. To look first, `uvx git+https://github.com/arushatre/cmux-wrapped --demo` shows a deck of sample data.

This is an unofficial community project. It is not affiliated with or endorsed by cmux.

## Options

| Command | What it does |
| --- | --- |
| `cmux-wrapped` | Build this year's deck and open it. In January, last year's, unless you add `--year`. |
| `--year 2026`, `--month 2026-12` | Show another year, or one month |
| `--hide-names` | Leave project, workspace and custom agent names out of the whole deck |
| `--with-zsh` | Add your top commands from zsh history, in all terminals |
| `--demo` | Show the sample deck |
| `--output FILE`, `--no-open` | Choose where the deck goes; don't open it |
| `cmux-wrapped share`, `cmux-wrapped unshare` | Put your numbers online and get a link; delete it. See [Share a link](#share-a-link). |
| `cmux-wrapped status` | Show what is being collected, and your link if you shared one |
| `cmux-wrapped doctor` | Check the setup. The report has no personal data, so it's safe to paste into an issue. |

`uvx` doesn't install a `cmux-wrapped` command. Either [install it](#install-for-a-fuller-deck), or put `uvx git+https://github.com/arushatre/cmux-wrapped` where the table says `cmux-wrapped`. The deck and its numbers stay in `~/.cmux-wrapped`. To delete them, run `uvx git+https://github.com/arushatre/cmux-wrapped uninstall --purge`; if you shared a link, run `unshare` first.

In the deck, use the arrow keys, click, or swipe. **Save image** exports a 1080x1920 PNG, **Copy image** puts the same picture on the clipboard, and on the last card **Save summary** exports a 1080x1350 image with the main numbers. Images show "Project A", "Workspace A" and "Other agents" instead of your own names unless you tick **Names in image**.

## Install, for a fuller deck

cmux keeps about 32 MB of events, which can be a week for a busy user. To keep the counts for longer:

```
uv tool install git+https://github.com/arushatre/cmux-wrapped
cmux-wrapped install
```

`install` shows what it will add and store, then asks. It adds two LaunchAgents that run independently:

- **An event copier** saves cmux's events, minus any text.
- **A poller** notes, every 45 seconds, which workspaces are open and whether you're away (no input for 15 minutes). Once a day it saves token counts per agent session.

By default cmux only answers programs started inside cmux, so the background jobs read its log on disk instead. That covers everything except live workspace snapshots. To add those, choose **Automation mode** in cmux Settings > Automation. The trade is that any app running under your macOS account can then control cmux. This tool never changes that setting.

After upgrading, run `cmux-wrapped install` again so the background jobs use the new version.

## Share a link

```
cmux-wrapped share      # shows exactly what it will send, asks, then prints a link
cmux-wrapped unshare    # deletes the link
```

There is no account. `share` sends numbers and dates, never names or prompts; [Privacy](#privacy) has the full list. Anyone with the link can see them. Sharing again replaces what is there and keeps the same link. `--heatmap` adds the heatmap, which is off by default because it reveals your daily schedule.

The only key to your link is in `~/.cmux-wrapped/share.json`. Run `unshare` before you delete that folder, or the link stays online. Chat apps and social sites may keep their own copy of a link's preview image after you delete it.

## Uninstall

```
cmux-wrapped uninstall            # turn collection off, keep your data
cmux-wrapped uninstall --purge    # also delete ~/.cmux-wrapped
uv tool uninstall cmux-wrapped
```

## Privacy

- Nothing leaves your Mac unless you choose to share. There is no account, telemetry or CDN, and the deck's own security policy blocks network requests. Only `share` and `unshare` use the internet.
- cmux's and Claude's files are only read. They are never written, locked or moved.
- Prompt text, previews, command arguments, notification text, question answers and file contents are dropped before anything is saved. [`sanitize.py`](https://github.com/arushatre/cmux-wrapped/blob/main/src/cmux_wrapped/sanitize.py) is a short allowlist you can check.
- What the background collector saves, in `~/.cmux-wrapped`, readable only by you:
  - event names and times, and ids (of sessions, workspaces and so on)
  - full folder paths, and agent, model and tool names; in Automation mode also workspace names
  - token counts, how many tabs and workspaces were open, and how long each prompt was
  - whether a prompt was typed or automatic (a yes or no, worked out from its first characters), and whether you approved or denied a request (never what you typed)
  - when you were at your Mac, when it slept, and when you last used the keyboard or mouse
- The latest deck and its numbers are saved there too, and the key to your link if you share one.
- A normal deck shows project names, one workspace name and the names of any custom agents. Use `--hide-names` for one that contains none.

If you run `share` and say yes, this is everything in the upload. It is built from [one short list](https://github.com/arushatre/cmux-wrapped/blob/main/src/cmux_wrapped/online.py), and printed before you are asked:

- **Dates:** the first and last day covered by the whole deck, and by the events, prompts and tokens in it.
- **Personality:** which one you got, if there was enough to tell.
- **Agents:** which known agents you used, most used first. Any other agent is sent as "other".
- **Workspaces:** how many, tabs and split panes opened, the most open at once, switches, and the longest time one was neglected.
- **Focus:** total time, days with any, and the longest block.
- **Prompts:** how many, days with any, and the longest streak.
- **Requests from agents:** how many, answered, approved and denied, the median response time, and the time agents waited on you.
- **Agent work:** total time, runs, the most at once, the longest run, time while you were elsewhere, tool calls, and finished subagents.
- **Totals:** projects, sessions, output tokens, and tokens read from cache.
- **This week, last week, the deck's year and, in January, this year:** for each, the days covered, focus time, prompts, the most workspaces open at once and the most agents at once.
- **The heatmap,** only with `--heatmap`: focus time or prompts for each hour of each weekday.
- **A version number** for the upload's format.

Names of workspaces, projects, folders, commands, models and custom tools are never sent, nor are prompts or raw events. The request also carries your link's id and its key, and like any website, the site sees your IP address. The [privacy page](https://cmux-wrapped.vercel.app/privacy) covers the rest: signing in, leaderboards, cookies and deleting things.

## How each stat is calculated

Every card shows the dates its own data covers. A card without enough data is left out, and a card that claims a habit or a favourite needs the minimum given here. Days and hours are in your local time zone.

| Card | Calculation |
| --- | --- |
| Workspaces | Distinct workspace ids with any activity. Also the tabs and split panes opened. |
| Peak open | The most workspaces open at once, added up across windows |
| Focus time | Time with a cmux window as the key window, while you were there. With the collector, "there" comes from macOS idle time: after 15 minutes without input, or when the Mac sleeps, it ends at your last input. Without it, a stretch ends at your last action if the next one is over 15 minutes later. Agents working and notifications coming in don't count as you. |
| Longest focus block | Focus joined across breaks of up to 2 minutes. The breaks don't count towards it. |
| Heatmap | Focus time per hour and weekday, or prompts if there is under an hour of focus. The card needs that hour or 20 prompts, and activity on 2 dates in its brightest hour. |
| Busiest day | The day with the most prompts, or the most focus if there are none. Focus settles a tie. The card needs 3 days with activity, and one ahead of all others. |
| Switches | Selections of a different workspace |
| Prompts | Prompts sent to any agent cmux reports. The same prompt in two logs counts once. Messages nobody typed (agent reports, background task notices, messages from other sessions, and Claude Code's own when a usage limit resets) don't count, here or as a sign that you were there. |
| Streak | The most days in a row with at least one prompt. The card needs 3. |
| Requests | Permissions, plans and questions from agents. The response time is the median wait for those answered in cmux's feed. Approvals and denials are counted only where cmux logged the decision. A plan sent back with feedback is a denial. |
| Time agents waited on you | From each request to its logged answer. If no answer was logged, the wait ends at the first tool call, tool result, prompt, finish or session end from the same agent session. Notifications and finished subagents don't end it. Overlapping waits in one session count once. Requests with no known end, or cut off by the agent restarting, are left out. The card needs 2 requests and a minute of waiting. |
| Claude models | Share of Claude Code output tokens per model, top 3, in sessions cmux saw. The card needs at least 2 models, 10,000 output tokens, and one model ahead. |
| Agent hours | All agent runs added up. A run starts at a prompt or tool call and ends when the agent finishes. More than 10 quiet minutes ends it at the last activity. Parallel agents each count. Agents whose finishes mostly aren't logged are left out. |
| Most agents at once | The most runs going at the same moment. Subagents aren't counted. |
| Longest run | The longest single run |
| While you were elsewhere | Agent run time while no cmux window was the key window |
| Agent tools and subagents | Tool calls, with the top 5 names, and subagents that finished. Tool names outside a built-in list are counted as "Custom tools". |
| Projects | Prompts per Git repository, or per folder outside one. If no prompt has a folder, visits to workspaces there. The card needs 10 in the top project, and more than in any other. |
| Most neglected workspace | The longest time between two visits to a workspace (selecting it or sending a prompt there), or from the last visit until it was closed. One you never returned to or closed isn't counted, nor is time that overlaps a hole in the log. The card needs 24 hours. |
| Agents and tokens | Sessions per agent. Tokens are Claude Code output tokens, including subagents, in sessions cmux saw. Each message counts once. |
| Most typed command | Only with `--with-zsh`: command names in your zsh history. The card needs one typed 10 times, and more than any other. |
| Personality | The first rule below that fits. It takes activity on 3 days (a prompt, or a minute of focus), and 20 prompts or an hour of focus. With less, the last card says it is too early to call. |

| Personality | Rule |
| --- | --- |
| The Night Shift | 30% or more of your prompts between 10 pm and 5 am (at least 20 prompts) |
| The Orchestrator | 4 or more agents working at the same moment |
| The Air Traffic Controller | 10 or more workspaces open at once |
| The Talent Agent | 3 or more different agents, with 2 or more sessions each |
| The Delegator | At least 3 agent hours, half or more of them while cmux wasn't in front |
| The Deep Diver | A focus block of 90 minutes or more |
| The Channel Surfer | 20 or more switches per hour of focus (at least an hour) |
| The Conversationalist | 25 or more prompts a day, on 3 or more days with prompts |
| The Minimalist | Never more than 2 workspaces open at once, counted on 3 or more days |
| The Regular | None of the above |

The numbers are also saved to `~/.cmux-wrapped/stats.json`. Its format is versioned and [documented](https://github.com/arushatre/cmux-wrapped/blob/main/docs/stats-schema.md).

## Known limits

- Without the collector, focus, switches and workspaces go back only as far as cmux's event log. Prompts, sessions and requests go back further.
- Reading without touching anything for over 15 minutes isn't counted as focus.
- Without the collector, a script or agent that opens, closes or switches tabs, panes or workspaces looks like you, so it can count as focus while cmux is in front. While the collector runs, only keyboard and mouse input counts.
- A prompt that an agent types into a terminal with `cmux send`, or that a plugin or script runs with `claude -p`, looks like one of yours, so it counts.
- Answers you type in the terminal, rather than in cmux's feed, aren't logged by cmux. They count as requests, but not towards the response time, approvals or denials.
- When an answer isn't logged, other tool calls running in the same session can make a wait look shorter than it was.
- Token counts exist only for Claude Code, which deletes old transcripts after about 30 days unless the collector has saved the counts.
- If the collector is off for so long that cmux's log rotates past it, those events are gone. The deck says so.
- If cmux gives a workspace a new id, it counts as a new workspace.

## Licence

[MIT](https://github.com/arushatre/cmux-wrapped/blob/main/LICENSE). The deck uses the [Geist](https://github.com/vercel/geist-font) typefaces under the [SIL Open Font License](https://github.com/arushatre/cmux-wrapped/blob/main/src/cmux_wrapped/assets/OFL.txt), and [React](https://react.dev) under the [MIT licence](https://github.com/arushatre/cmux-wrapped/blob/main/src/cmux_wrapped/assets/React-LICENSE.txt). See [CONTRIBUTING](https://github.com/arushatre/cmux-wrapped/blob/main/CONTRIBUTING.md) to help out, and the [changelog](https://github.com/arushatre/cmux-wrapped/blob/main/CHANGELOG.md) for what's in each version.
