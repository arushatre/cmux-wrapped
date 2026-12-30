// What the deck is given: stats.json (docs/stats-schema.md), or a shared link's upload (docs/ARCHITECTURE.md, section 5).

export const COMMAND = "uvx git+https://github.com/arushatre/cmux-wrapped";

/* The same names and rules as PERSONALITIES in aggregate.py. A test compares them. */
export const PERSONALITIES: Record<string, [name: string, rule: string]> = {
  "night-shift": ["The Night Shift", "30% or more of your prompts came between 10 pm and 5 am"],
  "orchestrator": ["The Orchestrator", "4 or more agents working at the same moment"],
  "air-traffic": ["The Air Traffic Controller", "10 or more workspaces open at once"],
  "talent-agent": ["The Talent Agent", "3 or more different agents on the payroll, with 2 or more sessions each"],
  "delegator": ["The Delegator", "half or more of your agents' hours came while cmux wasn't in front"],
  "deep-diver": ["The Deep Diver", "a focus block of 90 minutes or more"],
  "channel-surfer": ["The Channel Surfer", "20 or more workspace switches per hour of focus"],
  "conversationalist": ["The Conversationalist", "25 or more prompts a day on the days you prompted"],
  "minimalist": ["The Minimalist", "never more than 2 workspaces open at once"],
  "regular": ["The Regular", "none of the extreme patterns, which is a pattern"],
};

export type Dates = { from: string; to: string };
/** Any stat can be missing, so each card checks its own. The shapes are in docs/stats-schema.md. */
export type Stats = Record<string, any>;
export type Data = { stats: Stats; range: Dates & { days: number }; gaps: unknown[]; sources: { collector: boolean }; names_hidden: boolean; sample?: boolean; shared?: boolean };

/** An upload in the shape the cards read. What isn't uploaded stays undefined. */
function fromUpload({ range, ranges, personality, agents, stats: n, heatmap: cells }: any): Data {
  const [name, rule] = PERSONALITIES[personality] ?? [];
  const { events, prompts } = ranges, stats: Stats = { personality: name && { key: personality, name, rule } };
  const put = (key: string, value: unknown, dates: Dates, rest: object) => { if (value) stats[key] = { ...dates, ...rest }; };
  put("workspaces", n.workspaces, events, { count: n.workspaces, tabs: n.tabs, panes: n.panes });
  put("peak_open", n.peak_workspaces, events, { count: n.peak_workspaces });
  put("focus", n.focus_seconds, events, { seconds: n.focus_seconds, days: n.focus_days || 0 });
  put("longest_block", n.longest_block_seconds, events, { seconds: n.longest_block_seconds });
  put("switches", n.switches, events, { count: n.switches });
  put("prompts", n.prompts, prompts, { count: n.prompts });
  put("streak", n.streak_days, prompts, { days: n.streak_days });
  put("requests", n.requests, prompts, { count: n.requests, answered: n.median_answer_seconds === undefined ? 0 : n.answered || 0,
    approved: n.approved || 0, denied: n.denied || 0, median_seconds: n.median_answer_seconds });
  put("waited", n.waited_seconds, prompts, { seconds: n.waited_seconds, requests: n.requests });
  put("agent_time", n.agent_seconds, events, { seconds: n.agent_seconds, runs: n.agent_runs || 0 });
  put("agents_at_once", n.agents_at_once, events, { count: n.agents_at_once });
  put("longest_run", n.longest_run_seconds, events, { seconds: n.longest_run_seconds, agent: "unknown" });
  put("unattended", n.unattended_seconds, events, { seconds: n.unattended_seconds, of: n.agent_seconds });
  put("tools", n.tool_calls, events, { count: n.tool_calls, subagents: n.subagents });
  put("project_count", n.projects, range, { count: n.projects });
  put("neglected", n.neglected_seconds, events, { seconds: n.neglected_seconds });
  put("agents", n.sessions || n.output_tokens, n.output_tokens ? ranges.tokens : range, { sessions: n.sessions || 0,
    list: (agents.length ? agents : ["claude"]).map((agent: string) => ({ agent })),
    tokens: n.output_tokens && { output: n.output_tokens, cache_read: n.cache_read_tokens || 0, models: [] } });
  const unit = n.focus_seconds >= 3600 || !n.prompts ? "focus_seconds" : "prompts";
  put("heatmap", cells && cells.flat().some(Boolean), unit === "prompts" ? prompts : events || range, { unit, cells });
  return { range: { ...range, days: (Date.parse(range.to) - Date.parse(range.from)) / 864e5 + 1 }, gaps: [], sources: { collector: true }, names_hidden: true, shared: true, stats };
}

export const readData = (given: any): Data => given.deck ? fromUpload(given.deck) : given;
