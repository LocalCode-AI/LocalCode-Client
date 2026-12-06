import type { SettingView } from "../acp/types";
import type { IconName } from "./Icon";

// How the settings dialog is laid out: sections named after what people look for (the model, the
// look, what the agent may do, the voice), not after the agent's own groups. Overview first, with
// the settings changed most; small titled parts inside each section. The search knows each
// section's words, German ones too, so "Sprache" finds Voice and "Farbe" finds Appearance.

export const OVERVIEW = "Overview";
export const MODEL = "Model";
export const APPEARANCE = "Appearance";
export const PERMISSIONS = "Permissions";
export const AGENT = "Agent";
export const VOICE = "Voice";
export const INTEGRATIONS = "Integrations";
/** The app's own section: notifications, the tray, quick entry, graphics, its version and updates. */
export const DESKTOP = "App";
/** Where settings go that the mapping below does not know yet. */
export const MORE = "More";

interface SectionDef {
  title: string;
  icon: IconName;
  description: string;
  /** Its titled parts, each with the agent's setting ids in the order they show. */
  parts: Array<[string, string[]]>;
  /** More words the search finds it by, English and German. */
  words: string;
}

const SECTIONS: SectionDef[] = [
  { title: OVERVIEW, icon: "grid", description: "What you change most, at a glance.", parts: [], words: "overview start home übersicht" },
  {
    title: MODEL, icon: "server", description: "Where your model runs, which one, and how it answers.",
    parts: [["Server", ["provider", "url", "servers"]], ["Model", ["model", "thinking", "toolMode"]], ["Answers", ["style", "temperature", "maxTokens"]]],
    words: "model server ollama lm studio address connection test more servers mac thinking answer style modell verbindung adresse antwort stil denken",
  },
  {
    title: APPEARANCE, icon: "window", description: "How LocalCode looks and moves, and how the window is arranged.",
    parts: [["Motion", ["animations"]]],
    words: "appearance theme dark light winter snow colour color look layout window arrange sidebar motion animations aussehen farbe hell dunkel schnee fenster anordnen",
  },
  {
    title: PERMISSIONS, icon: "check", description: "What the agent may do without asking you first.",
    parts: [["Rules", ["permissions"]], ["Trusted folders", ["trusted"]], ["Dangerous commands", ["dangerous"]]],
    words: "permissions rules allow ask deny trust trusted folders dangerous safety rechte erlauben freigabe regeln vertrauen sicherheit",
  },
  {
    title: AGENT, icon: "thread", description: "What the agent reads, remembers, and how much it does at once.",
    parts: [["Project", ["rules", "lspAutoInstall"]], ["Memory", ["memory"]], ["Context", ["autoCompact"]], ["Threads", ["threads.parallel"]], ["Other agents", ["hub"]]],
    words: "agent project rules memory context compact threads parallel other agents hub language servers projekt regeln gedächtnis kontext",
  },
  {
    title: VOICE, icon: "mic", description: "Speak instead of typing.",
    parts: [["Your own server", ["voice.url", "voice.model", "voice.language"]]],
    words: "voice dictation speech microphone whisper transcription language sprache diktat diktieren mikrofon sprechen spracheingabe",
  },
  {
    title: INTEGRATIONS, icon: "plug", description: "Other tools LocalCode works with.",
    parts: [["MCP servers", ["mcp"]], ["Hooks", ["hooks"]], ["Discord", ["discord"]]],
    words: "integrations mcp tools github database hooks discord status plugins werkzeuge",
  },
  {
    title: DESKTOP, icon: "monitor", description: "This app: notifications, the tray, quick entry, its version and updates.",
    parts: [["Updates", ["updateCheck"]]],
    words: "app desktop notifications tray quick entry shortcut graphics gpu about version update updates tour benachrichtigungen schnelleingabe grafik aktualisierung",
  },
];

const BY_TITLE = new Map(SECTIONS.map((d) => [d.title, d]));
const SECTION_OF = new Map(SECTIONS.flatMap((d) => d.parts.flatMap(([, ids]) => ids.map((id) => [id, d.title] as const))));
const SUB_OF = new Map(SECTIONS.flatMap((d) => d.parts.flatMap(([name, ids]) => ids.map((id) => [id, name] as const))));
const ROW_ORDER = new Map(SECTIONS.flatMap((d) => d.parts.flatMap(([, ids]) => ids.map((id, i) => [id, i] as const))));

export interface Section { id: string; title: string; icon: IconName; description: string; rows: SettingView[] }
export interface SubGroup { name: string; rows: SettingView[] }
export interface Found { section: Section; rows: SettingView[]; about: boolean }

export const subGroupOf = (id: string): string => SUB_OF.get(id) ?? MORE;

/**
 * Every section in its fixed order, each with the agent's settings that belong there. Overview,
 * Appearance and App show something of the app's own and are always there; the others only with
 * settings in them. Settings the mapping does not know go to a section after Integrations, named
 * after the agent's group. `groups` is kept for that order.
 */
export function buildSections(groups: string[], list: SettingView[]): Section[] {
  const always = new Set([OVERVIEW, APPEARANCE, DESKTOP]);
  const known = SECTIONS.map((d) => ({ id: d.title, title: d.title, icon: d.icon, description: d.description, rows: list.filter((s) => SECTION_OF.get(s.id) === d.title) }));
  const unknown = list.filter((s) => !SECTION_OF.has(s.id));
  const extraNames = [...groups, ...unknown.map((s) => s.group)].filter((g, i, all) => all.indexOf(g) === i && unknown.some((s) => s.group === g));
  const extra = extraNames.map((g) => ({ id: g, title: g, icon: "gear" as IconName, description: "More settings from the agent.", rows: unknown.filter((s) => s.group === g) }));
  const out = known.filter((x) => always.has(x.title) || x.rows.length);
  const at = out.findIndex((x) => x.title === DESKTOP);
  out.splice(at, 0, ...extra);
  // Until the agent answers there is only the app's own section.
  return list.length ? out : out.filter((x) => x.title === DESKTOP);
}

/** A section's rows in its titled parts, in the mapping's order; unknown ones under More. */
export function subGroups(rows: SettingView[]): SubGroup[] {
  const by = new Map<string, SettingView[]>();
  for (const s of rows) {
    const name = subGroupOf(s.id);
    by.set(name, [...(by.get(name) ?? []), s]);
  }
  const order = (name: string) => {
    for (const d of SECTIONS) { const i = d.parts.findIndex(([n]) => n === name); if (i >= 0) return i; }
    return Infinity;
  };
  const place = (s: SettingView) => ROW_ORDER.get(s.id) ?? 0;
  return [...by]
    .map(([name, r]) => ({ name, rows: [...r].sort((a, b) => place(a) - place(b)) }))
    .sort((a, b) => order(a.name) - order(b.name));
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
 * Settings whose label, hint, part or section has every word of the query, by section; a query
 * that names a section itself ("voice", "Sprache") brings all of it. `hintOf` is the hint as the
 * app shows it. App matches on what its own parts show too.
 */
export function searchSections(sections: Section[], query: string, hintOf: (s: SettingView) => string = (s) => s.hint): Found[] {
  const terms = words(query);
  if (!terms.length) return [];
  const out: Found[] = [];
  for (const sec of sections) {
    if (sec.title === OVERVIEW) continue;
    const named = hits(`${sec.title} ${BY_TITLE.get(sec.title)?.words ?? ""}`, terms);
    // Settings that match themselves first; a section named as a whole only when none of them does.
    const own = sec.rows.filter((s) => hits(`${s.label} ${hintOf(s)} ${subGroupOf(s.id)} ${sec.title}`, terms));
    const rows = own.length ? own : named ? sec.rows : [];
    const about = sec.title === DESKTOP && (named || hits("About LocalCode Desktop version Agent commit Updates Check for updates", terms));
    if (rows.length || about) out.push({ section: sec, rows, about });
  }
  return out;
}

/** Whether a query names a section by its words (for the parts of the app the search shows whole). */
export function namesSection(title: string, query: string): boolean {
  const terms = words(query);
  return !!terms.length && hits(`${title} ${BY_TITLE.get(title)?.words ?? ""}`, terms);
}
