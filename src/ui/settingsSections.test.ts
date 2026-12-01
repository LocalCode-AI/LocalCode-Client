import { describe, expect, it } from "vitest";
import type { SettingView } from "../acp/types";
import { DESKTOP, buildSections, searchSections, sectionOf, subGroupOf, subGroups } from "./settingsSections";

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
];
const GROUPS = ["Model and server", "Agent", "Interface", "Integrations"];

describe("settings sections", () => {
  it("has one section per agent group, in the agent's order, then Desktop", () => {
    const list = buildSections(GROUPS, AGENT);
    expect(list.map((x) => x.title)).toEqual([...GROUPS, DESKTOP]);
    expect(list.at(-1)!.rows).toEqual([]);
    // Each has an icon and a one-line description.
    for (const x of list) {
      expect(x.icon).toBeTruthy();
      expect(x.description).toMatch(/^[A-Z].*\.$/);
      expect(x.description).not.toMatch(/[–—]/);
    }
  });

  it("leaves out groups with nothing to show, and keeps groups the agent did not list", () => {
    const list = buildSections(["Agent", "Empty"], [s("rules", "Agent"), s("newThing", "Labs")]);
    expect(list.map((x) => x.title)).toEqual(["Agent", "Labs", DESKTOP]);
    expect(list[1].icon).toBe("gear");
  });

  it("is only Desktop while the agent has not answered", () => {
    expect(buildSections([], []).map((x) => x.title)).toEqual([DESKTOP]);
  });

  it("finds the section that holds a setting", () => {
    const list = buildSections(GROUPS, AGENT);
    expect(sectionOf(list, "trusted")).toBe("Agent");
    expect(sectionOf(list, "nope")).toBeUndefined();
  });
});

describe("sub-groups", () => {
  const rows = (group: string) => AGENT.filter((x) => x.group === group);
  const names = (group: string) => subGroups(rows(group)).map((g) => [g.name, g.rows.map((r) => r.id)]);

  it("splits each agent group into small titled parts", () => {
    expect(names("Model and server")).toEqual([
      ["Server", ["provider", "url"]], ["Model", ["model", "toolMode"]], ["Answers", ["temperature", "maxTokens"]],
    ]);
    expect(names("Agent")).toEqual([
      ["Permissions", ["dangerous", "trusted"]], ["Project", ["rules", "lspAutoInstall"]], ["Other agents", ["hub"]],
    ]);
    expect(names("Interface")).toEqual([["Motion", ["animations"]], ["Updates", ["updateCheck"]]]);
    expect(names("Integrations")).toEqual([["Discord", ["discord"]]]);
  });

  it("puts settings it does not know into More, at the end", () => {
    expect(subGroupOf("someNewSetting")).toBe("More");
    const list = subGroups([s("someNewSetting", "Agent"), s("rules", "Agent"), s("other", "Agent")]);
    expect(list.map((g) => [g.name, g.rows.map((r) => r.id)])).toEqual([["Project", ["rules"]], ["More", ["someNewSetting", "other"]]]);
  });
});

describe("search", () => {
  const sections = buildSections(GROUPS, AGENT);
  const found = (q: string) => searchSections(sections, q).map((r) => [r.section.title, r.rows.map((x) => x.id), r.about]);

  it("matches labels and hints in every section, grouped by section", () => {
    expect(found("rm -rf")).toEqual([["Agent", ["dangerous"], false]]);
    expect(found("TEMPERATURE")).toEqual([["Model and server", ["temperature"], false]]);
  });

  it("needs every word, in any order, and also reads sub-group names", () => {
    expect(found("folders trusted")).toEqual([["Agent", ["trusted"], false]]);
    expect(found("permissions")).toEqual([["Agent", ["dangerous", "trusted"], false]]);
  });

  it("finds the app's own version and updates under Desktop", () => {
    expect(found("version")).toEqual([[DESKTOP, [], true]]);
    expect(found("updates")).toEqual([["Interface", ["updateCheck"], false], [DESKTOP, [], true]]);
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
