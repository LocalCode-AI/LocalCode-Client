import type { SettingView } from "../acp/types";
import type { IconName } from "./Icon";

// How the settings dialog orders what the agent sends: one section per agent group, small titled
// parts inside each, and the app's own section last.

/** The app's own section: its version, the agent's, and updates. */
export const DESKTOP = "Desktop";
/** Where settings go that the mapping below does not know yet. */
export const MORE = "More";

const SECTION_LOOK: Record<string, { icon: IconName; description: string }> = {
  "Model and server": { icon: "server", description: "Where the model runs and how it answers." },
  Agent: { icon: "thread", description: "What the agent may do on its own, and what it reads." },
  Interface: { icon: "window", description: "How LocalCode looks and moves." },
  Integrations: { icon: "plug", description: "Other apps LocalCode talks to." },
  [DESKTOP]: { icon: "monitor", description: "This app: notifications, its version and updates." },
};
const OTHER_LOOK = { icon: "gear" as IconName, description: "More settings from the agent." };

// Sub-groups in the order they are shown; ids from the agent's src/shared/settings.ts.
const SUB_GROUPS: Array<[string, string[]]> = [
  ["Server", ["provider", "url"]],
  ["Model", ["model", "toolMode"]],
  ["Answers", ["temperature", "maxTokens"]],
  ["Permissions", ["dangerous", "trusted", "permissions"]],
  ["Context", ["autoCompact"]],
  ["Project", ["rules", "lspAutoInstall"]],
  ["Memory", ["memory"]],
  ["Other agents", ["hub"]],
  ["Threads", ["threads.parallel"]],
  ["Motion", ["animations"]],
  ["Updates", ["updateCheck"]],
  ["Discord", ["discord"]],
  ["Hooks", ["hooks"]],
  ["MCP servers", ["mcp"]],
  ["Voice", ["voice.url", "voice.model", "voice.language"]],
];
const SUB_OF = new Map(SUB_GROUPS.flatMap(([name, ids]) => ids.map((id) => [id, name] as const)));
const SUB_ORDER = new Map(SUB_GROUPS.map(([name], i) => [name, i]));
const ROW_ORDER = new Map(SUB_GROUPS.flatMap(([, ids]) => ids.map((id, i) => [id, i] as const)));

// What the Desktop section shows, so the search finds it too.
const DESKTOP_WORDS = "About LocalCode Desktop version Agent commit Updates Check for updates";

export interface Section { id: string; title: string; icon: IconName; description: string; rows: SettingView[] }
export interface SubGroup { name: string; rows: SettingView[] }
export interface Found { section: Section; rows: SettingView[]; about: boolean }

export const subGroupOf = (id: string): string => SUB_OF.get(id) ?? MORE;

function section(title: string, rows: SettingView[]): Section {
  return { id: title, title, rows, ...(SECTION_LOOK[title] ?? OTHER_LOOK) };
}

/** The agent's groups in its order (empty ones left out, unlisted ones after them), then Desktop. */
export function buildSections(groups: string[], list: SettingView[]): Section[] {
  const names = [...groups];
  for (const s of list) if (!names.includes(s.group)) names.push(s.group);
  const out = names
    .map((g) => section(g, list.filter((s) => s.group === g)))
    .filter((x) => x.rows.length && x.title !== DESKTOP);
  return [...out, section(DESKTOP, [])];
}

/**
 * A section's rows in their titled parts, parts and rows in the mapping's order; settings it does
 * not know come last, under More, in the agent's order.
 */
export function subGroups(rows: SettingView[]): SubGroup[] {
  const by = new Map<string, SettingView[]>();
  for (const s of rows) {
    const name = subGroupOf(s.id);
    by.set(name, [...(by.get(name) ?? []), s]);
  }
  const rank = (name: string) => SUB_ORDER.get(name) ?? Infinity;
  const place = (s: SettingView) => ROW_ORDER.get(s.id) ?? 0;
  return [...by]
    .map(([name, r]) => ({ name, rows: [...r].sort((a, b) => place(a) - place(b)) }))
    .sort((a, b) => rank(a.name) - rank(b.name));
}

export function sectionOf(sections: Section[], settingId: string): string | undefined {
  return sections.find((x) => x.rows.some((s) => s.id === settingId))?.id;
}

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
const hits = (text: string, terms: string[]) => {
  const t = text.toLowerCase();
  return terms.every((w) => t.includes(w));
};

/**
 * Settings whose label, hint, part or section has every word of the query, by section. `hintOf`
 * is the hint as the app shows it. Desktop matches on what its About part shows.
 */
export function searchSections(sections: Section[], query: string, hintOf: (s: SettingView) => string = (s) => s.hint): Found[] {
  const terms = words(query);
  if (!terms.length) return [];
  const out: Found[] = [];
  for (const sec of sections) {
    const rows = sec.rows.filter((s) => hits(`${s.label} ${hintOf(s)} ${subGroupOf(s.id)} ${sec.title}`, terms));
    const about = sec.title === DESKTOP && hits(`${DESKTOP_WORDS} ${sec.title}`, terms);
    if (rows.length || about) out.push({ section: sec, rows, about });
  }
  return out;
}
