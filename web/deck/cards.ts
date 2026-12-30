// The cards, in order: their words, and which chart each has. Null means there wasn't enough data, so the card is left out.
import { blocks, busyPanes, calendar, type Chart, dayBars, dayOf, dayStrip, dwindle, each, heatmap, lit, minutes, mosaic, per, rows, type Share, shares, stripes, tiles, turns, waffle } from "./charts.ts";
import { COMMAND, type Data, type Dates, type Stats } from "./data.ts";
import { agentName, ahead, clock, custom, date, DAYS, dayNo, fromNo, isoDay, known, modelName, num, own, pick, plural, short, span, time, topDay, wait, weekday } from "./words.ts";

export type Card = { tab: string; lead: string; big: string; tail: string; quip: string; unit?: string; fine?: string; when: Dates | null; alt: string; chart: Chart;
  /** `named`: the big words are somebody's own name for something. `names`: such a name is elsewhere on the card. */
  named?: boolean; names?: boolean; gradient?: boolean; ring?: boolean; finale?: boolean };
type Count = { name: string; count: number };
const ALL = Infinity;

/** What the deck rests on. Prompts often reach back further than cmux's event log. */
export function coverage(S: Stats): string {
  const e = S.workspaces || S.focus || S.agent_time, p = S.prompts, n = (r: Dates) => { const d = dayNo(r.to) - dayNo(r.from) + 1; return num(d) + plural(d, " day"); };
  return !e && !p ? "" : "Based on " + (e && p && n(e) !== n(p) ? n(e) + " of events and " + n(p) + " of prompts." : n(p && !e ? p : e) + " of activity.");
}

function make(DATA: Data, S: Stats): Card[] {
  const SHARED = !!DATA.shared, COVERAGE = coverage(S);
  const cards: [tab: string, card: () => Omit<Card, "tab"> | null | false | undefined][] = [
    ["Hello", () => SHARED ? { gradient: true, lead: "Somebody shared their", big: "cmux Wrapped.", tail: "", unit: COVERAGE, quip: "On these cards, “you” means them.",
      fine: "Counted on their own Mac, and self-reported.", when: DATA.range, alt: "A pattern of panes", chart: (w, h) => busyPanes(13, w, h) } : ({ gradient: true, lead: "Some people close their tabs.", big: "You use cmux.", tail: "",
      unit: COVERAGE, quip: DATA.range.days < 14 ? "It hasn’t been long, but the panes have already started talking." : "Here is what the panes saw.",
      fine: DATA.gaps.length ? "cmux’s log rotated while the collector was off, so " + DATA.gaps.length + plural(DATA.gaps.length, " stretch is", " stretches are") + " missing." : "Everything here was counted on your Mac, from logs cmux already keeps.",
      when: DATA.range, alt: "A pattern of panes", chart: (w, h) => busyPanes(13, w, h) })],
    ["Workspaces", (s = S.workspaces) => s && ({ lead: "You worked in", big: num(s.count), tail: plural(s.count, "workspace"),
      quip: pick(s.count, [[2, "One. Singular. Are you all right? Do you need us to open another?"], [8, "A sensible number. Your sidebar still fits on the screen."], [30, "Each one was going to be quick."], [100, "We’d bet that three of them are called “test”."], [ALL, "That isn’t a sidebar. That’s a phone book."]]),
      unit: each("pane", s.count, 240, "workspace"), fine: (s.tabs ? "You also opened " + num(s.tabs) + plural(s.tabs, " tab") + (s.panes ? " and " + num(s.panes) + plural(s.panes, " split pane") : "") + ". " : "") + "Counts every workspace that showed any activity.", when: s,
      alt: "A field of panes for " + s.count + plural(s.count, " workspace"), chart: (w, h) => mosaic(Math.max(1, Math.round(s.count / per(s.count, 240))), w, h) })],
    ["At the peak", (s = S.peak_open) => s && s.count > 1 && ({ lead: "At your peak you had", big: num(s.count), tail: "workspaces open at once",
      quip: pick(s.count, [[4, "Restraint. We’ve read about it."], [9, "Enough to lose one. Not enough to lose the one that matters."], [16, "Somewhere in there, an agent was waiting for a yes."], [ALL, "Your Mac would like a word. It will have to queue."]]),
      unit: "Each new pane splits the last one in half." + (s.count > 40 ? " These are the first 40." : ""), fine: s.at ? "Reached on " + date(isoDay(s.at)) + " at " + time(s.at) + "." : "", when: s,
      alt: s.count + " panes, shrinking", chart: (w, h) => dwindle(Math.min(s.count, 40), w, h) })],
    ["Focus", (s = S.focus) => s && ({ lead: "cmux had your attention for", big: span(s.seconds), tail: "across " + s.days + plural(s.days, " day"),
      quip: pick(s.seconds, [[3600, "Short and sweet. The agents barely noticed you were gone."], [36e3, "The agents did the rest while you got a snack."], [36e4, "Enough time to learn the oboe. You chose panes."], [ALL, "At this point cmux should be paying you rent."]]),
      fine: "Focus is time with a cmux window in front and you at the keyboard. Agents working alone don’t count.", when: s,
      ...(s.by_day ? { unit: "Each bar is one " + (dayNo(s.to) - dayNo(s.from) > 62 ? "week." : "day."), alt: "Bars of focus time. The top day was " + topDay(s.by_day, span), chart: (w, h) => dayBars(s.by_day, s, w, h, span) } : minutes(s.seconds)) })],
    ["Longest block", (s = S.longest_block, away = s && (Date.parse(s.end) - Date.parse(s.start)) / 1000 - s.seconds) => s && s.seconds >= 300 && ({ lead: "Your longest focus block was", big: span(s.seconds), tail: "",
      quip: pick(s.seconds, [[1500, "Then something, somewhere, went ding."], [5400, "Nobody knows what you were doing, but it was clearly important."], [14400, "Your chair has filed a complaint."], [ALL, "Please drink some water. We’ll wait."]]),
      fine: "A look at another app for under 2 minutes doesn’t end a block.", when: s,
      ...(s.start ? { unit: date(isoDay(s.start)) + ", " + time(s.start) + " to " + time(s.end) + (away >= 60 ? ", minus " + span(away) + " in other apps." : "."), alt: "The day hour by hour, with the block filled in", chart: (w, h) => dayStrip(s.start, s.end, w, h) } : minutes(s.seconds)) })],
    ["Standing date", (s = S.heatmap) => { if (!s) return null;
      let best = [0, 0]; s.cells.forEach((row: number[], d: number) => row.forEach((v, hr) => { if (v > s.cells[best[0]][best[1]]) best = [d, hr]; }));
      const [d, hr] = best;
      return { lead: "You and cmux have a standing date,", big: DAYS[d], tail: "at " + clock(hr),
        quip: hr < 5 ? "Most people are asleep. Your agents aren’t, and apparently neither are you." : hr < 9 ? "Before breakfast. The agents respect you, or fear you." : hr < 18 ? "Office hours. How respectable." : "“Just one more prompt” has claimed another evening.",
        unit: s.unit === "prompts" ? "Brighter means more prompts sent in that hour." : "Brighter means more focus time in that hour.", fine: SHARED ? "Their local time." : "Your local time.", when: s,
        alt: "Heatmap of activity by hour and weekday. The brightest hour is " + DAYS[d] + " at " + clock(hr), chart: (w, h) => heatmap(s, w, h) }; }],
    ["Busiest day", (s = S.busiest_day) => s && ({ lead: "Your busiest day was", big: date(s.day, false),
      tail: s.prompts ? num(s.prompts) + plural(s.prompts, " prompt") + (s.focus_seconds >= 60 ? " and " + span(s.focus_seconds) + " of focus" : "") : span(s.focus_seconds) + " of focus",
      quip: "It was a " + DAYS[weekday(s.day)] + ". " + (weekday(s.day) > 4 ? "Weekends are a social construct." : "You had other plans that day. Allegedly."),
      unit: "Each block is a day. A bigger block means more " + (s.prompts ? "prompts." : "focus time."), fine: "", when: s, alt: "Calendar with " + date(s.day) + " highlighted",
      chart: (w, h) => calendar(s.prompts ? S.prompts.by_day : S.focus.by_day, s, w, h, [s.day], s.prompts ? (v) => num(v) + plural(v, " prompt") : (v) => v ? span(v) : "nothing") })],
    ["Switching", (s = S.switches) => s && s.count > 4 && ({ lead: "You switched workspace", big: num(s.count), tail: "times",
      quip: pick(s.count, [[50, "Calm. Deliberate. Slightly suspicious."], [300, "Checking on the agents. Then checking on the agents you just checked on."], [2000, "What you call multitasking, the panes call being haunted."], [ALL, "The sidebar has applied for hazard pay."]]),
      unit: each("stripe", s.count, 130, "switch", "switches"), fine: (S.focus && S.focus.seconds >= 3600 ? "That is " + Math.round(s.count * 3600 / S.focus.seconds) + " per hour of focus." : ""), when: s,
      alt: "A field of stripes", chart: (w, h) => stripes(Math.max(1, Math.round(s.count / per(s.count, 130))), w, h) })],
    ["Prompts", (s = S.prompts) => s && ({ lead: "You sent", big: num(s.count), tail: plural(s.count, "prompt"),
      quip: pick(s.count, [[50, "Few words. We assume they were good ones."], [500, "A healthy share of them were just “continue”. We didn’t look, but we know."], [5000, "“No, the other file.” We didn’t keep your prompts, but we’ve met you."], [ALL, "You could have just written the code. We checked. It’s too late now."]]),
      unit: each("block", s.count, 1500, "prompt") + (s.by_day ? " The colour changes with each new day." : ""), fine: (s.longest_characters >= 500 ? "Your longest ran to " + num(s.longest_characters) + " characters. We counted them without keeping them." : ""), when: s,
      alt: "A field of blocks", chart: (w, h) => blocks(s.count, "prompt", s.by_day && turns(dayOf(s.by_day, per(s.count, 1500)))).chart(w, h) })],
    ["Streak", (s = S.streak) => s && s.days >= 3 && ({ lead: "You prompted for", big: num(s.days) + " days", tail: "in a row",
      quip: pick(s.days, [[7, "A habit is forming. We saw nothing."], [15, "Weekends were mentioned. You did not take the hint."], [30, "Duolingo has asked for your details."], [ALL, "At this point the agents would call someone if you missed a day."]]),
      when: s, ...(s.start ? { unit: "Each block is a day. A bigger block means more prompts.", fine: "From " + date(s.start, false) + " to " + date(s.end) + ".", alt: "Calendar with the streak highlighted",
      chart: (w, h) => calendar(S.prompts.by_day, s, w, h, Array.from({ length: s.days }, (_, i) => fromNo(dayNo(s.start) + i)), (v) => num(v) + plural(v, " prompt")) }
        : { unit: each("pane", s.days, 240, "day"), alt: "A field of panes", chart: (w, h) => mosaic(Math.round(s.days / per(s.days, 240)), w, h) }) })],
    ["Requests", (s = S.requests) => { if (!s) return null;
      const names = { permission: "Permissions", question: "Questions", plan: "Plans" }, list = Object.entries<number>(s.kinds || { Approved: s.approved, Denied: s.denied, "Everything else": s.count - s.approved - s.denied }).filter(([, v]) => v).map(([k, v]) => ({ name: own(names, k) ?? k, value: v, text: num(v) })).sort((a, b) => b.value - a.value);
      const m = s.median_seconds;
      return { ring: true, lead: "Your agents stopped to ask you", big: num(s.count), tail: plural(s.count, "time"),
        quip: m == null ? "They asked in cmux’s feed. The feed is still waiting to hear back." : m < 10 ? "You answered in " + wait(m) + ". Nobody reads that fast. We won’t tell." : m < 120 ? "You answered in " + wait(m) + ". For an agent, that’s an eternity." : "You answered in " + wait(m) + ". The agent has taken up knitting.",
        unit: (s.kinds ? "Requests by kind." : "Requests by outcome.") + (s.approved || s.denied ? " You approved " + num(s.approved) + " and denied " + num(s.denied) + "." : ""),
        fine: s.answered ? num(s.answered) + " answered in cmux’s feed, with a " + (s.answered > 1 ? "median " : "") + "wait of " + wait(m) + ". Answers typed in the terminal aren’t logged." : "None were answered in cmux’s feed. Answers typed in the terminal aren’t logged, so there is no response time.", when: s,
        alt: list.map((l: Share) => l.name + " " + l.text).join(", "), chart: (w, h) => shares(list, w, h) }; }],
    ["Waiting", (s = S.waited) => { if (!s || s.requests < 2 || s.seconds < 60) return null;
      const minutes = Math.round(s.seconds / 60), k = per(minutes, 1500), longest = s.longest_seconds === undefined ? 0 : Math.max(1, Math.round(s.longest_seconds / 60 / k));
      return { ring: true, lead: "Your agents waited on you for", big: span(s.seconds), tail: SHARED ? "" : "across " + num(s.requests) + " requests",
        quip: pick(s.seconds, [[600, "They have waited longer for npm install."], [7200, "They said to take your time. They were being polite."], [ALL, "They could have just done it. They were raised better than that."]]),
        unit: each("block", minutes, 1500, "minute") + (longest ? " The brightest blocks are the longest wait." : ""), fine: (longest ? "The longest was " + span(s.longest_seconds) + ". " : "") + "A wait ends when you answer, or at the agent’s next step if the answer wasn’t logged." + (s.unknown ? " Left out: " + num(s.unknown) + plural(s.unknown, " request") + " with no known end." : ""), when: s,
        alt: "A field of blocks", chart: (w, h) => waffle(Math.max(1, Math.round(minutes / k)), w, h, lit(longest)) }; }],
    ["Models", (t = S.agents && S.agents.tokens) => { if (!t || t.models.length < 2 || t.output < 1e4 || !ahead(t.models.map((m: any) => m.output))) return null;
      const list = t.models.map((m: any) => ({ name: modelName(m.model), value: m.output, text: Math.round(m.output / t.output * 100) + "%" }));
      return { lead: "Your go-to Claude model was", big: list[0].name, tail: "with " + list[0].text + " of the output",
        quip: t.models[0].output > t.output * .8 ? "The others are on the bench. They have noticed." : "You do see other models. It’s an open relationship.",
        unit: "Output tokens by model" + (list.length > 2 ? ", top 3." : "."), fine: "Claude Code only, in sessions cmux saw.", when: t,
        alt: list.map((l: Share) => l.name + " " + l.text).join(", "), chart: (w, h) => rows(list, w, h) }; }],
    ["Agent work", (s = S.agent_time) => s && ({ lead: "Your agents worked for", big: span(s.seconds), tail: "across " + num(s.runs) + plural(s.runs, " run"),
      quip: S.focus && s.seconds > S.focus.seconds ? "That is longer than you did. Nobody is keeping score. They are, though." : pick(s.seconds, [[36e3, "They didn’t ask for a break. They did ask for permission."], [36e4, "None of them has asked about holiday pay. Yet."], [ALL, "Somewhere, a union organiser just looked up."]]),
      fine: "A run starts at a prompt or tool call and lasts until the agent finishes. Quiet stretches over 10 minutes don’t count. Agents working at the same time each count.", when: s,
      ...(s.by_day ? { unit: "Each bar is one " + (dayNo(s.to) - dayNo(s.from) > 62 ? "week." : "day."), alt: "Bars of agent time. The top day was " + topDay(s.by_day, span), chart: (w, h) => dayBars(s.by_day, s, w, h, span) } : minutes(s.seconds)) })],
    ["At once", (s = S.agents_at_once) => s && s.count > 1 && ({ lead: "At one point you had", big: num(s.count), tail: "agents working at once",
      quip: pick(s.count, [[3, "One to do the work. One to undo it."], [5, "You weren’t coding. You were chairing a meeting."], [9, "That isn’t a workflow. That’s a kitchen on a Saturday night."], [ALL, "Legally, this may be a small company."]]),
      unit: each("pane", s.count, 60, "agent session"), fine: (s.at ? "Reached on " + date(isoDay(s.at)) + " at " + time(s.at) + ". " : "") + "Subagents aren’t counted here.", when: s,
      alt: s.count + " panes side by side", chart: (w, h) => busyPanes(Math.round(s.count / per(s.count, 60)), w, h, 1) })],
    ["Longest run", (s = S.longest_run) => s && s.seconds >= 300 && ({ lead: "The longest an agent kept going was", big: span(s.seconds), names: custom([s.agent]), tail: s.agent === "unknown" ? "" : "That was " + (s.agent === "other" ? "one of your other agents" : agentName(s.agent)) + ".",
      quip: pick(s.seconds, [[1200, "Long enough to make coffee. You made coffee, didn’t you?"], [3600, "You said “quick fix”. It heard “quest”."], [10800, "Entire films are shorter, and have fewer edits."], [ALL, "It has seen things in that repository. It won’t talk about them."]]),
      fine: "One session, with no quiet stretch over 10 minutes.", when: s,
      ...(s.start ? { unit: date(isoDay(s.start)) + ", " + time(s.start) + " to " + time(s.end) + ".", alt: "The day hour by hour, with the run filled in", chart: (w, h) => dayStrip(s.start, s.end, w, h) } : minutes(s.seconds)) })],
    ["Elsewhere", (s = S.unattended) => { if (!s || s.seconds < 300) return null;
      const share = Math.round(s.seconds / s.of * 100), list = [{ name: "Elsewhere", value: s.seconds, text: span(s.seconds) }, { name: "With cmux in front", value: s.of - s.seconds, text: span(s.of - s.seconds) }].filter((l) => l.value >= 60);
      return { lead: "While you were elsewhere, your agents put in", big: span(s.seconds), tail: "",
        quip: share >= 50 ? "Delegation, or neglect? The results look the same." : share >= 20 ? "You went to look at one other tab. They noticed." : "You barely left their side. They felt very supported.",
        unit: "Agent time, by whether cmux was in front.", fine: share + "% of agent time came while cmux wasn’t the window in front. The logs can’t say where you were.", when: s,
        alt: list.map((l: Share) => l.name + " " + l.text).join(", "), chart: (w, h) => shares(list, w, h) }; }],
    ["Tools", (s = S.tools) => s && s.count >= 10 && ({ lead: "Your agents reached for tools", big: num(s.count), tail: "times",
      quip: !s.list || !ahead(s.list.map((l: Count) => l.count)) ? "Somebody has to do the typing." : own({ Bash: "Most of all, Bash. Give an agent a terminal and it will use the terminal.", Read: "Most of all, they read. Somebody has to.", Edit: "Most of all, they edited. Some of the edits even stayed.", Write: "Most of all, they wrote. The files are multiplying." }, s.list[0].name) ?? "Most of all, " + s.list[0].name + ".",
      fine: s.subagents ? "They also sent out " + num(s.subagents) + plural(s.subagents, " subagent") + " that finished " + plural(s.subagents, "its", "their") + " work." : "", when: s,
      ...(s.list ? { unit: "The top tools, by number of calls.", alt: s.list.map((l: Count) => l.name + " " + l.count).join(", "), chart: (w, h) => rows(s.list.map((l: Count) => ({ name: l.name, value: l.count, text: num(l.count) })), w, h) }
        : blocks(s.count, "call")) })],
    ["Top project", (s = S.projects) => s && s.list[0].count >= 10 && ahead(s.list.map((l: Count) => l.count)) && ({ named: true, lead: "Your top project was", big: s.list[0].name, tail: "with " + num(s.list[0].count) + plural(s.list[0].count, " " + s.unit.slice(0, -1)),
      quip: s.total === 1 ? "Your only project, in fact. Commitment looks good on you." : pick(s.total, [[4, "The others know they aren’t the favourite."], [10, "The rest were side projects. So was this one, once."], [ALL, "Out of " + s.total + ". Finishing one is also allowed."]]),
      unit: (s.unit === "prompts" ? "Prompts" : "Visits") + " by project" + (s.total > s.list.length ? ", top " + s.list.length + "." : "."), fine: "A project is a Git repository, or a folder if there isn’t one. Ranked by " + (s.unit === "prompts" ? "prompts sent there." : "visits."), when: s,
      alt: s.list.map((l: Count) => l.name + " " + l.count).join(", "), chart: (w, h) => rows(s.list.map((l: Count) => ({ name: l.name, value: l.count, text: num(l.count) })), w, h) })],
    ["Projects", (s = S.project_count) => s && ({ lead: "You worked on", big: num(s.count), tail: plural(s.count, "project"),
      quip: pick(s.count, [[2, "Just the one. Commitment looks good on you."], [6, "A sensible number. So far."], [ALL, "Finishing one is also allowed."]]),
      unit: each("pane", s.count, 240, "project"), fine: "A project is a Git repository, or a folder if there isn’t one.", when: s,
      alt: "A field of panes", chart: (w, h) => mosaic(Math.round(s.count / per(s.count, 240)), w, h) })],
    ["Neglected", (s = S.neglected) => { if (!s || s.seconds < 86400) return null;
      const d = Math.floor(s.seconds / 86400), hours = Math.floor(s.seconds / 3600), k = per(hours, 1500);
      return { named: !!s.name, ring: true, lead: "Left alone the longest:", big: s.name || (SHARED ? "One of them" : "A workspace"), tail: num(d) + plural(d, " day") + " without a visit",
        quip: s.closed ? "Then you closed it. No goodbye, no explanation." : pick(d, [[3, "It told the other panes you were just busy."], [8, "It has started seeing other terminals."], [ALL, s.start ? "Then you walked back in as if nothing had happened." : "It has stopped asking when you’re coming back."]]),
        unit: each("block", hours, 1500, "hour") + " The colour changes every 24 hours.", fine: (s.start ? "From " + date(isoDay(s.start)) + " to " + date(isoDay(s.end)) + ", when you " + (s.closed ? "closed it" : "came back") + ". " : "") + "Workspaces you never returned to or closed aren’t counted.", when: s,
        alt: "A field of blocks", chart: (w, h) => waffle(Math.round(hours / k), w, h, turns((i) => Math.floor(i * k / 24))) }; }],
    ["Agents", (s = S.agents) => { if (!s) return null;
      const t = s.tokens, one = s.list.length === 1 && s.list[0].agent !== "other", mine = (s.list.find((a: any) => a.agent === "claude") || s).sessions, books = t ? t.output * .75 / 587287 : 0;
      const list = s.list.map((a: any) => ({ name: agentName(a.agent), value: a.sessions, text: num(a.sessions || 0) + plural(a.sessions, " session") })).slice(0, 7);
      if (SHARED) list.forEach((l: Share) => { l.value = 1; l.text = ""; });
      return { names: custom(s.list.map((a: any) => a.agent)), lead: t ? "Claude Code wrote you" : "You ran", big: t ? short(t.output) : num(s.sessions), tail: t ? "tokens" + (SHARED ? "" : " in " + num(mine) + plural(mine, " session")) : plural(s.sessions, "agent session"),
        quip: t ? (books >= 1.5 ? "That’s about " + num(Math.round(books)) + " copies of War and Peace. You skimmed the diff." : "Not quite War and Peace. Give it time.") : s.sessions < 10 ? "Every crew starts somewhere." : one ? "All with the same agent. Monogamy isn’t dead." : s.list.length < 2 ? "" : "One of them is your favourite. The others can tell.",
        unit: SHARED ? "Agents used, most sessions first." : t && one ? "Tokens by kind." : "Sessions by agent.", fine: (t ? "Output tokens only, and only sessions cmux saw. Another " + short(t.cache_read) + " were re-read from cache." + (one ? "" : " Token counts exist only for Claude Code.") : "Only sessions cmux saw.") + (s.list.length > 7 ? " Showing the top 7 agents." : ""), when: s,
        alt: list.map((l: Share) => l.name + " " + l.text).join(", "),
        chart: t && one && !SHARED ? (w, h) => rows([["Written to cache", t.cache_write], ["Output", t.output], ["Fresh input", t.input]].filter((k) => k[1]).sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value, text: short(value) })), w, h) : (w, h) => shares(list, w, h) }; }],
    ["Commands", (s = S.commands) => s && s.list[0].count >= 10 && ahead(s.list.map((l: Count) => l.count)) && ({ lead: "Your most typed command was", big: s.list[0].name, tail: num(s.list[0].count) + plural(s.list[0].count, " time"),
      quip: own({ git: "Mostly “git status”, we assume. For comfort.", ls: "Still there. All of it. You checked.", cd: "You do get around.", claude: "Asking for help is a strength.", vim: "Did you ever get out?", nvim: "The config is nearly finished." }, s.list[0].name) ?? "Your fingers know it better than your PIN.",
      unit: "Your top commands, by times typed.", fine: "From zsh history in all terminals, not just cmux. Command names only." + (s.dated ? "" : " This history has no timestamps, so it covers everything in the file."), when: s.from ? s : null,
      alt: s.list.map((l: Count) => l.name + " " + l.count).join(", "), chart: (w, h) => rows(s.list.map((l: Count) => ({ name: l.name, value: l.count, text: num(l.count) })), w, h) })],
    ["You", (s = S.personality) => {
      const facts = [S.agent_time && [span(S.agent_time.seconds), "of agent work"], S.agents_at_once && S.agents_at_once.count > 1 && [num(S.agents_at_once.count), "agents at once"], S.workspaces && [num(S.workspaces.count), plural(S.workspaces.count, "workspace")], S.focus && [span(S.focus.seconds), "in focus"], S.prompts && [num(S.prompts.count), plural(S.prompts.count, "prompt")], S.switches && [num(S.switches.count), plural(S.switches.count, "switch", "switches")], S.agents && S.agents.sessions && [num(S.agents.sessions), plural(S.agents.sessions, "agent session")], S.peak_open && [num(S.peak_open.count), "open at once"]].filter(Boolean) as [string, string][];
      if (!s && !facts.length) return null;
      const QUIPS: Record<string, string> = { orchestrator: "You don’t play an instrument. You wave, and things happen.", delegator: "You set the work in motion, then went to find a snack. Leadership.", "night-shift": "The agents never sleep. You took it as a challenge.", "air-traffic": "Everything is in the air and nothing has collided. Yet.", "talent-agent": "You don’t write code. You manage talent.", "deep-diver": "You went in after lunch and came out in another season.", "channel-surfer": "Nothing on? Try the next one. And the next one.", conversationalist: "You’d have been great at letters.", minimalist: "One pane. One purpose. Unsettling calm.", regular: "Balanced in all things. The panes speak highly of you." };
      return { ...(s ? { lead: "Your cmux personality:", big: s.name, quip: QUIPS[s.key] } : { lead: "Too early to call your cmux personality.", big: "Ask again later.", quip: "" }), tail: "",
        fine: (s ? "The rule: " + s.rule + "." : "It takes activity on 3 days, and 20 prompts or an hour of focus.") + (SHARED ? " Get yours: " + COMMAND : DATA.sources.collector ? "" : " Want a fuller deck next time? The README says how to keep counting."), when: DATA.range, finale: true, gradient: true, alt: facts.map((f) => f.join(" ")).join(", "),
        chart: (w, h) => tiles(facts, w, h) }; }],
  ];
  return cards.flatMap(([tab, card]) => { const made = card(); return made ? [{ tab, ...made }] : []; });
}

/** The cards, and the same ones with project, workspace and custom agent names replaced, for images. */
export function makeCards(data: Data): { cards: Card[]; safeCards: Card[] } {
  const S = data.stats, cards = make(data, S);
  if (data.names_hidden) return { cards, safeCards: cards };
  const safe = { ...S }, { projects: p, neglected: n, longest_run: r, agents: a } = S;
  if (p) safe.projects = { ...p, list: p.list.map((l: object, i: number) => ({ ...l, name: "Project " + "ABCDE"[i] })) };
  if (n && n.name) safe.neglected = { ...n, name: "Workspace A" };
  if (r && custom([r.agent])) safe.longest_run = { ...r, agent: "other" };
  if (a) {
    const other = a.list.filter((l: any) => !known(l.agent)), sessions = other.reduce((sum: number, l: any) => sum + l.sessions, 0);
    if (other.length) safe.agents = { ...a, list: a.list.filter((l: any) => known(l.agent)).concat({ agent: "other", sessions }).sort((x: any, y: any) => y.sessions - x.sessions) };
  }
  return { cards, safeCards: make(data, safe) };
}
/** The card to draw in an image: with real names only if they were asked for. */
export const forImage = (deck: ReturnType<typeof makeCards>, at: number, named: boolean) => (named ? deck.cards : deck.safeCards)[at];
/** Whether that choice is offered: where there is a name to show. */
export const offersNames = (card: Card, data: Data) => !!(card.named || card.names) && !data.names_hidden;
