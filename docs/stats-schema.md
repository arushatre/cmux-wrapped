# stats.json, schema version 1

Written to `~/.cmux-wrapped/stats.json` each time a deck is built, in one atomic step. Fields may be added within a version. `schema_version` goes up when a field is removed or changes meaning.

Times ending in `Z` are UTC. Days (`YYYY-MM-DD`), hours and weekdays are local. Durations are in seconds.

## Top level

| Field | Meaning |
| --- | --- |
| `schema_version` | `1` |
| `tool_version`, `generated_at` | What built the file, and when |
| `sample` | `true` only for `--demo` |
| `names_hidden` | `true` if built with `--hide-names`; project names are then "Project A" and so on, the workspace name is "Workspace A", and agents cmux doesn't know are `other` |
| `requested` | `{year, month}` asked for; `month` may be `null` |
| `range` | `{from, to, days}` really covered by any stat, or `null` if there is no data |
| `stats` | See below |
| `gaps` | `[{from, to}]` stretches missing from the event log |
| `sources` | `{collector, event_log, workstream}`: which inputs had data |
| `warnings` | `{malformed_lines, unreadable_files}` |

## stats

A key is missing when there wasn't enough data. The [README](../README.md#how-each-stat-is-calculated) has the minimums for `heatmap`, `busiest_day` and `personality`. Counts, such as those in `projects`, are here at any size, and the deck decides whether they are enough for a card. Every entry except `personality` has its own `from` and `to` days. `commands` has them only if `dated` is true.

| Key | Fields |
| --- | --- |
| `workspaces` | `count` (with any activity; only being open is none), `created`, `tabs`, `panes` (tabs and split panes opened) |
| `peak_open` | `count`, `at` |
| `switches` | `count` |
| `focus` | `seconds`, `days` (days with any focus), `by_day` `{day: seconds}` |
| `longest_block` | `seconds` (focus only), `start`, `end`, `blocks` (how many there were) |
| `heatmap` | `unit` (`focus_seconds` or `prompts`), `cells[weekday][hour]`, Monday first |
| `busiest_day` | `day`, `prompts`, `focus_seconds` |
| `streak` | `days` (most days in a row with a prompt), `start`, `end` |
| `agent_time` | `seconds` (all agent runs added up), `runs`, `by_day` `{day: seconds}` |
| `agents_at_once` | `count`, `at` |
| `longest_run` | `seconds`, `start`, `end`, `agent` (`unknown` if not named, `other` as above) |
| `unattended` | `seconds` (agent time with no cmux window as the key window), `of` (all agent time); only if there are window events |
| `tools` | `count` (tool calls), `subagents` (finished), `list` of up to 5 `{name, count}`; names outside a built-in list are `Custom tools` |
| `prompts` | Typed ones only, without automatic messages: `count`, `active_days`, `by_day` `{day: count}`, `longest_characters` (if known) |
| `requests` | `count`, `answered` (in cmux's feed), `kinds` `{permission, plan, question}`, `median_seconds` (if any were answered), `approved` and `denied` (if cmux logged any decision) |
| `waited` | `seconds` (overlaps in one session count once), `requests` (how many it rests on), `unknown` (requests with no known end, left out), `longest_seconds` |
| `neglected` | `seconds`, `start` (last visit), `end` (next visit or close), `closed` (`true` if it ended by closing), `name` (if known) |
| `projects` | `unit` (`prompts` or `visits`), `total`, `list` of up to 5 `{name, count}` |
| `agents` | `sessions`, `list` of `{agent, sessions, prompts}`, `tokens` (if known) |
| `agents.tokens` | `output`, `input`, `cache_read`, `cache_write`, `models` (top 3 `{model, output}`), `from`, `to` |
| `commands` | `scope` (`all terminals`), `dated`, `list` of up to 5 `{name, count}`; only with `--with-zsh` |
| `personality` | `key`, `name`, `rule` |
