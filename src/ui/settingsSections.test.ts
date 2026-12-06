import { describe, expect, it } from "vitest";
import type { SettingView } from "../acp/types";
import { DESKTOP, OVERVIEW, buildSections, namesSection, searchSections, sectionOf, subGroupOf, subGroups } from "./settingsSections";

const s = (id: string, group: string, extra: Partial<SettingView> = {}): SettingView => ({ id, group, label: id, hint: "", kind: "toggle", value: "on", ...extra });

// The agent's settings (src/shared/settings.ts in the CLI), in its order, without the terminal-only mouse.
const AGENT = [
  s("provider", "Model and server", { label: "server", hint: "Which app runs the model" }),
  s("url", "Model and server", { label: "address" }),
  s("model", "Model and server", { label: "model" }),
  s("temperature", "Model and server", { label: "temperature", hint: "Lower is more precise" }),
  s("maxTokens", "Model and server", { label: "answer length" }),
  s("toolMode", "Model and server", { label: "tool calls" }),
  s("lspAutoInstall", "Agent", { label: "install language servers" }),
  s("hub", "Agent", { label: "Talk to other agents" }),
  s("dangerous", "Agent", { label: "dangerous commands", hint: "rm -rf, force push and the like" }),
  s("trusted", "Agent", { label: "trusted folders" }),
  s("rules", "Agent", { label: "project rules" }),
  s("animations", "Interface", { label: "animations", hint: "Fades, glows and smooth scrolling" }),
  s("updateCheck", "Interface", { label: "update check" }),
  s("discord", "Integrations", { label: "discord status" }),
  s("voice.url", "Integrations", { label: "transcription server" }),
];
const GROUPS = ["Model and server", "Agent", "Interface", "Integrations"];

describe("settings sections", () => {
  it("are named after what people look for, Overview first and the app last", () => {
    const list = buildSections(GROUPS, AGENT);
    expect(list.map((x) => x.title)).toEqual([OVERVIEW, "Model", "Appearance", "Permissions", "Agent", "Voice", "Integrations", DESKTOP]);
    expect(list[0].rows).toEqual([]);
    // Each has an icon and a one-line description.
    for (const x of list) {
      expect(x.icon).toBeTruthy();
      expect(x.description).toMatch(/^[A-Z].*\.$/);
      expect(x.description).not.toMatch(/[–—]/);
    }
  });

  it("puts each setting where it is looked for, not where the agent grouped it", () => {
    const list = buildSections(GROUPS, AGENT);
    const of = (id: string) => sectionOf(list, id);
    expect([of("trusted"), of("dangerous"), of("rules"), of("voice.url"), of("discord"), of("updateCheck"), of("animations")])
      .toEqual(["Permissions", "Permissions", "Agent", "Voice", "Integrations", DESKTOP, "Appearance"]);
    expect(of("nope")).toBeUndefined();
  });

  it("keeps settings it does not know in a section of their own, before the app", () => {
    const list = buildSections(["Agent"], [s("rules", "Agent"), s("newThing", "Labs")]);
    expect(list.map((x) => x.title)).toEqual([OVERVIEW, "Appearance", "Agent", "Labs", DESKTOP]);
    expect(list[3].icon).toBe("gear");
  });

  it("is only the app while the agent has not answered", () => {
    expect(buildSections([], []).map((x) => x.title)).toEqual([DESKTOP]);
  });
});

describe("parts", () => {
  const list = buildSections(GROUPS, AGENT);
  const names = (title: string) => subGroups(list.find((x) => x.title === title)!.rows).map((g) => [g.name, g.rows.map((r) => r.id)]);

  it("split each section into small titled parts", () => {
    expect(names("Model")).toEqual([["Server", ["provider", "url"]], ["Model", ["model", "toolMode"]], ["Answers", ["temperature", "maxTokens"]]]);
    expect(names("Permissions")).toEqual([["Trusted folders", ["trusted"]], ["Dangerous commands", ["dangerous"]]]);
    expect(names("Agent")).toEqual([["Project", ["rules", "lspAutoInstall"]], ["Other agents", ["hub"]]]);
    expect(names(DESKTOP)).toEqual([["Updates", ["updateCheck"]]]);
  });

  it("puts settings it does not know into More, at the end", () => {
    expect(subGroupOf("someNewSetting")).toBe("More");
    const l = subGroups([s("someNewSetting", "Agent"), s("rules", "Agent"), s("other", "Agent")]);
    expect(l.map((g) => [g.name, g.rows.map((r) => r.id)])).toEqual([["Project", ["rules"]], ["More", ["someNewSetting", "other"]]]);
  });
});

describe("search", () => {
  const sections = buildSections(GROUPS, AGENT);
  const found = (q: string) => searchSections(sections, q).map((r) => [r.section.title, r.rows.map((x) => x.id), r.about]);

  it("matches labels and hints in every section, grouped by section", () => {
    expect(found("rm -rf")).toEqual([["Permissions", ["dangerous"], false]]);
    expect(found("TEMPERATURE")).toEqual([["Model", ["temperature"], false]]);
  });

  it("needs every word, in any order", () => {
    expect(found("folders trusted")).toEqual([["Permissions", ["trusted"], false]]);
  });

  it("brings a whole section when the query names it, in German too", () => {
    expect(found("Sprache")).toEqual([["Voice", ["voice.url"], false]]);
    expect(found("mikrofon")).toEqual([["Voice", ["voice.url"], false]]);
    expect(found("rechte")).toEqual([["Permissions", ["dangerous", "trusted"], false]]);
    expect(namesSection("Appearance", "Farbe")).toBe(true);
    expect(namesSection("Appearance", "ollama")).toBe(false);
  });

  it("finds the app's own version and updates under App", () => {
    expect(found("version")).toEqual([[DESKTOP, ["updateCheck"], true]]);
    expect(found("updates")).toEqual([[DESKTOP, ["updateCheck"], true]]);
  });

  it("uses the hint the app shows when given one", () => {
    const r = searchSections(sections, "pick one", (x) => (x.id === "model" ? "Pick one of the models" : x.hint));
    expect(r.map((x) => x.rows.map((y) => y.id))).toEqual([["model"]]);
  });

  it("finds nothing for an empty query or a miss", () => {
    expect(found("   ")).toEqual([]);
    expect(found("zzz")).toEqual([]);
  });
});
