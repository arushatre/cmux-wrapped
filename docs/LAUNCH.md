# Launch material

Before posting:

- Push the release to GitHub, so the command in these posts runs the version they describe.
- Delete every `[BOARDS]` sentence unless the leaderboard is live. Delete every `[SHARE]` sentence unless share links work on the live site. Delete the tags either way.

## Demo video, 20 seconds

Record the `--demo` sample deck only, never your own. Full screen, 16:10, no sound needed. The "Sample data" tag stays in frame. The command prints a path with your user name in it, so crop or cut before that line.

| Time | On screen | Caption |
| --- | --- | --- |
| 0:00-0:03 | Terminal. Type `uvx git+https://github.com/arushatre/cmux-wrapped --demo`, press Return | One command. This is sample data. |
| 0:03-0:05 | Card 1: "You use cmux." | For people who live in cmux |
| 0:05-0:07 | Arrow key to card 2: workspaces | It counts your workspaces |
| 0:07-0:10 | Jump to the heatmap card (6) | And when you're in there |
| 0:10-0:13 | Jump to "Your agents waited on you for" (12) | And how long your agents waited |
| 0:13-0:15 | Jump to "While you were elsewhere" (17) | And what they did without you |
| 0:15-0:18 | Last card: the personality. Click **Copy image** | Copy or save any card as an image |
| 0:18-0:20 | End card: repo address | Unofficial community project. Your data stays on your Mac unless you share it. |

To jump to a card, add its number to the deck's address (`demo.html#12`), reload, and cut between recordings.

## Pictures

All of them show the sample deck, and each one says "Sample data". Use these, never your own deck.

| File | Shows | For |
| --- | --- | --- |
| [card-waiting.png](card-waiting.png) | Card 12: how long agents waited | X post 1 |
| [card-heatmap.png](card-heatmap.png) | Card 6: the heatmap | X post 2 |
| [card-personality.png](card-personality.png) | Card 22: the personality and main numbers | X post 3, LinkedIn |
| [demo.gif](demo.gif) | Six cards, one after another | The README |
| [sample.png](sample.png) | Four saved images side by side | The website's link preview |

The three cards are 2400x1350 (16:9), so X shows them whole.

## X posts

### 1

> I made cmux Wrapped: a recap deck from the logs cmux already keeps. Workspaces, focus, prompts, how long your agents waited on you. Runs on your Mac. Unofficial community project.
>
> github.com/arushatre/cmux-wrapped

### 2

> Want to see it before pointing it at your own logs? Add --demo for a deck of sample data.
>
> uvx git+https://github.com/arushatre/cmux-wrapped --demo
>
> Unofficial, not affiliated with cmux.

### 3

> cmux Wrapped keeps your data on your Mac unless you choose to share. [SHARE] Sharing shows you the exact upload first: numbers, dates and agent types. No names, no prompts. [BOARDS] There's a leaderboard if you want one.
>
> Unofficial. github.com/arushatre/cmux-wrapped

## LinkedIn

> I built a small thing: cmux Wrapped.
>
> cmux is a terminal for running coding agents in workspaces. It already keeps logs. This reads them, counts things, and gives you a deck of full-screen cards: how many workspaces you opened, when you were there, how long your agents waited on you for an answer. You can copy or save any card as an image.
>
> It runs on your Mac. Your data stays there unless you choose to share it.
>
> [SHARE] If you do, it shows you exactly what will be uploaded and asks first. Numbers, dates, agent types and your cmux personality, never names or prompts.
>
> [BOARDS] There's also a leaderboard, with self-reported numbers, for the competitive.
>
> It's an open-source, unofficial community project, not affiliated with or endorsed by cmux. You need macOS, cmux and uv. To try it on sample data first:
>
> uvx git+https://github.com/arushatre/cmux-wrapped --demo

## Show HN

**Title:** Show HN: cmux Wrapped – a recap deck from the logs cmux already keeps

**URL:** https://github.com/arushatre/cmux-wrapped

**Text:**

> cmux is a macOS terminal with workspaces for coding agents. It keeps logs, so I made a recap deck out of them. One command builds a single HTML file of full-screen cards: workspaces, focus time, prompts, agent run time, how long agents waited on you, and so on.
>
>     uvx git+https://github.com/arushatre/cmux-wrapped
>
> Add --demo to see a deck of sample data without cmux's logs.
>
> It's Python with no dependencies. cmux's and Claude Code's files are only read. Prompt text, command arguments and file contents are dropped before anything is saved, and the deck's content security policy blocks network requests. Data stays on your Mac unless you choose to share.
>
> [SHARE] Add `share` to the command above and it prints the exact JSON it would upload, asks, then gives you a link. It's numbers, dates, agent types and a personality, no names or prompts, and `unshare` in its place deletes it.
>
> [BOARDS] There's an optional leaderboard. The numbers are self-reported and it says so.
>
> Limits: cmux only keeps about 32 MB of events, so without the optional background collector the deck may cover as little as a week for a busy user. Token counts are Claude Code only.
>
> This is an unofficial community project, not affiliated with or endorsed by cmux.
