import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingsPayload, SkillsList } from "../acp/types";

// A fake agent: each test says how a method answers.
type Handler = (params: any) => unknown;
const handlers: Record<string, Handler> = {};
const calls: Array<{ method: string; params: any }> = [];
const fake = {
  request: vi.fn(async (method: string, params?: any) => {
    calls.push({ method, params });
    const h = handlers[method];
    if (!h) throw { code: -32601, message: `Method not found: ${method}` };
    return h(params);
  }),
};

vi.mock("./app", async (importOriginal) => ({ ...(await importOriginal<typeof import("./app")>()), agentClient: () => fake }));

const { settings } = await import("./app");
const s = await import("./skills");

const list: SkillsList = {
  skills: [
    { name: "review-pr", description: "Reviews pull requests.", scope: "project", path: "/p/.localcode/skills/review-pr/SKILL.md", enabled: true, editable: true, warnings: [] },
    { name: "commit", description: "Writes commit messages.", scope: "user", path: "/h/.localcode/skills/commit/SKILL.md", enabled: false, editable: true, warnings: [] },
    { name: "shared", description: "From elsewhere.", scope: "user", path: "/h/.agents/skills/shared/SKILL.md", enabled: true, editable: false, warnings: ["The name is longer than usual."] },
  ],
  skipped: [],
};
const trusted = (folders: string[]): SettingsPayload => ({
  groups: ["Agent"],
  settings: [{ id: "trusted", group: "Agent", label: "trusted folders", hint: "", kind: "action", value: `${folders.length}`, list: folders }],
});

beforeEach(() => {
  for (const k of Object.keys(handlers)) delete handlers[k];
  calls.length = 0;
  handlers["_localcode/skills/list"] = () => structuredClone(list);
  handlers["_localcode/settings/get"] = () => trusted(["/p"]);
  s.skills.value = [];
  s.skillDraft.value = null;
});

describe("loadSkills", () => {
  it("maps the rows and groups them into user and project", async () => {
    await s.loadSkills("/p");
    expect(calls.find((c) => c.method === "_localcode/skills/list")?.params).toEqual({ cwd: "/p" });
    expect(s.skills.value.map((r) => r.name)).toEqual(["review-pr", "commit", "shared"]);
    const g = s.groupSkills(s.skills.value);
    expect(g.user.map((r) => r.name)).toEqual(["commit", "shared"]);
    expect(g.project.map((r) => r.name)).toEqual(["review-pr"]);
    expect(s.skills.value[2]).toMatchObject({ editable: false, warnings: ["The name is longer than usual."] });
  });

  it("fills in what an older agent leaves out", async () => {
    handlers["_localcode/skills/list"] = () => ({ skills: [{ name: "a", description: "A.", scope: "user", path: "/h/a/SKILL.md", enabled: true }] });
    await s.loadSkills();
    expect(s.skills.value[0]).toMatchObject({ editable: false, warnings: [] });
  });

  it("knows whether the folder is trusted, from the trusted folders setting", async () => {
    await s.loadSkills("/p/sub");
    expect(s.skillsTrusted.value).toBe(true);
    expect(settings.value?.settings[0].list).toEqual(["/p"]);
    handlers["_localcode/settings/get"] = () => trusted(["/other"]);
    await s.loadSkills("/p");
    expect(s.skillsTrusted.value).toBe(false);
    await s.loadSkills();
    expect(s.skillsTrusted.value).toBe(false);
  });

  it("moves a new draft to another folder but closes an open skill of the old one", async () => {
    await s.loadSkills("/p");
    s.skillDraft.value = { ...s.newDraft("project"), name: "fresh" };
    handlers["_localcode/settings/get"] = () => trusted([]);
    await s.loadSkills("/q");
    expect(s.skillDraft.value).toMatchObject({ name: "fresh", cwd: "/q", scope: "user" });
    s.skillDraft.value = { ...s.newDraft("user"), isNew: false, name: "commit" };
    await s.loadSkills("/p");
    expect(s.skillDraft.value).toBeNull();
  });

  it("keeps the agent's error", async () => {
    handlers["_localcode/skills/list"] = () => { throw { code: -32602, message: "cwd must be an absolute path" }; };
    await s.loadSkills("p");
    expect(s.skillsError.value).toBe("cwd must be an absolute path");
  });
});

describe("isTrustedFolder", () => {
  it("matches the folder and everything inside it, on either slash", () => {
    expect(s.isTrustedFolder("C:\\work\\api", ["C:/work"])).toBe(true);
    expect(s.isTrustedFolder("C:/work", ["C:\\work\\"])).toBe(true);
    expect(s.isTrustedFolder("C:/workshop", ["C:/work"])).toBe(false);
    expect(s.isTrustedFolder("/home/a", [])).toBe(false);
  });
});

describe("toggleSkill", () => {
  beforeEach(async () => { await s.loadSkills("/p"); });

  it("switches at once and tells the agent", async () => {
    let seen: boolean | undefined;
    handlers["_localcode/skills/set"] = () => { seen = s.skills.value.find((r) => r.name === "commit")!.enabled; return {}; };
    expect(await s.toggleSkill("commit", true)).toBeNull();
    expect(seen).toBe(true);
    expect(calls.at(-1)).toEqual({ method: "_localcode/skills/set", params: { name: "commit", enabled: true } });
    expect(s.skills.value.find((r) => r.name === "commit")!.enabled).toBe(true);
  });

  it("switches back when the agent refuses", async () => {
    handlers["_localcode/skills/set"] = () => { throw { code: -32602, message: "Could not save the config." }; };
    expect(await s.toggleSkill("review-pr", false)).toBe("Could not save the config.");
    expect(s.skills.value.find((r) => r.name === "review-pr")!.enabled).toBe(true);
  });
});

describe("saveSkill", () => {
  beforeEach(async () => { await s.loadSkills("/p"); });

  it("puts the agent's message on the draft and keeps it open", async () => {
    handlers["_localcode/skills/save"] = () => { throw { code: -32602, message: "Another skill named commit in /p/.localcode/skills/commit takes precedence." }; };
    const draft = { ...s.newDraft("user"), name: "commit", description: "Writes commits.", body: "Do it." };
    s.skillDraft.value = draft;
    expect(await s.saveSkill(draft)).toBe(false);
    expect(s.skillDraft.value).toMatchObject({ name: "commit", busy: false, error: "Another skill named commit in /p/.localcode/skills/commit takes precedence." });
  });

  it("saves a new skill without overwrite, closes the draft and reloads", async () => {
    handlers["_localcode/skills/save"] = () => ({ path: "/h/.localcode/skills/fresh/SKILL.md" });
    const draft = { ...s.newDraft("project"), name: "fresh", description: "New.", body: "Steps." };
    s.skillDraft.value = draft;
    expect(await s.saveSkill(draft)).toBe(true);
    expect(calls.find((c) => c.method === "_localcode/skills/save")?.params).toEqual({
      name: "fresh", description: "New.", body: "Steps.", scope: "project", cwd: "/p", overwrite: false,
    });
    expect(s.skillDraft.value).toBeNull();
    const saved = calls.findIndex((c) => c.method === "_localcode/skills/save");
    expect(calls.slice(saved + 1).map((c) => c.method)).toContain("_localcode/skills/list");
  });

  it("overwrites when editing an existing skill", async () => {
    handlers["_localcode/skills/get"] = () => ({ name: "commit", description: "Writes commit messages.", body: "Old.", path: "/h/.localcode/skills/commit/SKILL.md", scope: "user", editable: true, truncated: false });
    handlers["_localcode/skills/save"] = () => ({ path: "/h/.localcode/skills/commit/SKILL.md" });
    await s.openSkill(s.skills.value[1]);
    expect(s.skillDraft.value).toMatchObject({ isNew: false, name: "commit", body: "Old.", editable: true });
    const draft = { ...s.skillDraft.value!, body: "New." };
    expect(await s.saveSkill(draft)).toBe(true);
    expect(calls.find((c) => c.method === "_localcode/skills/save")?.params).toMatchObject({ name: "commit", body: "New.", scope: "user", overwrite: true });
  });
});

describe("deleteSkill", () => {
  beforeEach(async () => { await s.loadSkills("/p"); });

  it("deletes, closes the open draft and reloads", async () => {
    handlers["_localcode/skills/delete"] = () => ({});
    s.skillDraft.value = { ...s.newDraft("user"), isNew: false, name: "commit" };
    expect(await s.deleteSkill("commit", "user")).toBe(true);
    expect(calls.find((c) => c.method === "_localcode/skills/delete")?.params).toEqual({ name: "commit", scope: "user", cwd: "/p" });
    expect(s.skillDraft.value).toBeNull();
  });

  it("shows a refusal on the draft", async () => {
    handlers["_localcode/skills/delete"] = () => { throw { code: -32602, message: "Only skills in a .localcode/skills folder can be deleted here." }; };
    s.skillDraft.value = { ...s.newDraft("user"), isNew: false, name: "shared" };
    expect(await s.deleteSkill("shared", "user")).toBe(false);
    expect(s.skillDraft.value?.error).toBe("Only skills in a .localcode/skills folder can be deleted here.");
  });
});

describe("folder switches", () => {
  it("shows a folder's rows only once its answer is in, and keeps the old ones when the list fails", async () => {
    await s.loadSkills("/p");
    let release!: () => void;
    handlers["_localcode/skills/list"] = () => new Promise((r) => { release = () => r({ skills: [], skipped: [] }); });
    const pending = s.loadSkills("/q");
    await Promise.resolve();
    expect(s.skillsCwd.value).toBe("/p");
    release();
    await pending;
    expect(s.skillsCwd.value).toBe("/q");
    handlers["_localcode/skills/list"] = () => { throw { code: -32603, message: "boom" }; };
    await s.loadSkills("/r");
    expect(s.skillsCwd.value).toBe("/q");
    expect(s.skillsError.value).toBe("boom");
  });

  it("keeps the files the agent could not read", async () => {
    handlers["_localcode/skills/list"] = () => ({ ...structuredClone(list), skipped: [{ path: "/h/.localcode/skills/x/SKILL.md", reason: "No closing ---" }] });
    await s.loadSkills("/p");
    expect(s.skillsSkipped.value).toEqual([{ path: "/h/.localcode/skills/x/SKILL.md", reason: "No closing ---" }]);
  });
});

describe("openSkill", () => {
  const detail = (name: string, body: string) => ({ name, description: "D.", body, path: `/h/.localcode/skills/${name}/SKILL.md`, scope: "user", editable: true, truncated: false });

  beforeEach(async () => { await s.loadSkills("/p"); });

  it("lets only the last of two quick clicks open", async () => {
    const waits: Record<string, () => void> = {};
    handlers["_localcode/skills/get"] = (p) => new Promise((r) => { waits[p.name] = () => r(detail(p.name, p.name)); });
    const a = s.openSkill(s.skills.value[0]);
    const b = s.openSkill(s.skills.value[1]);
    await Promise.resolve(); await Promise.resolve();
    waits.commit(); await b;
    waits["review-pr"](); await a;
    expect(s.skillDraft.value?.name).toBe("commit");
  });

  it("asks before replacing a changed draft; Keep editing keeps it, Discard opens the other row", async () => {
    handlers["_localcode/skills/get"] = (p) => detail(p.name, "Old.");
    await s.openSkill(s.skills.value[1]);
    s.editDraft({ body: "Changed." });
    calls.length = 0;
    await s.openSkill(s.skills.value[0]);
    expect(calls).toEqual([]);
    expect(s.skillDraft.value).toMatchObject({ name: "commit", body: "Changed.", ask: { kind: "discard" } });
    s.dropAsk();
    expect(s.skillDraft.value).toMatchObject({ name: "commit", body: "Changed.", ask: null });
    await s.openSkill(s.skills.value[0]);
    await s.discardDraft();
    expect(s.skillDraft.value).toMatchObject({ name: "review-pr", body: "Old.", ask: null });
  });

  it("opens an unchanged draft's neighbour at once", async () => {
    handlers["_localcode/skills/get"] = (p) => detail(p.name, "Old.");
    await s.openSkill(s.skills.value[1]);
    await s.openSkill(s.skills.value[0]);
    expect(s.skillDraft.value).toMatchObject({ name: "review-pr", ask: null });
  });

  it("asks before New skill replaces a changed skill", async () => {
    handlers["_localcode/skills/get"] = (p) => detail(p.name, "Old.");
    await s.openSkill(s.skills.value[1]);
    s.editDraft({ description: "Other." });
    s.openSkills(true);
    expect(s.skillDraft.value?.ask).toEqual({ kind: "discard", next: "new" });
    await s.discardDraft();
    expect(s.skillDraft.value).toMatchObject({ isNew: true, name: "" });
  });
});

describe("escapeSkills", () => {
  beforeEach(async () => {
    await s.loadSkills("/p");
    handlers["_localcode/skills/get"] = (p) => ({ name: p.name, description: "D.", body: "B.", path: `/h/.localcode/skills/${p.name}/SKILL.md`, scope: "user", editable: true, truncated: false });
    s.skillFocus.value = null;
  });

  it("closes the delete question first and sends focus back to Delete", async () => {
    await s.openSkill(s.skills.value[1]);
    s.askDelete();
    expect(s.escapeSkills(false)).toBe("handled");
    expect(s.skillDraft.value).toMatchObject({ name: "commit", ask: null });
    expect(s.skillFocus.value).toEqual({ to: "delete" });
  });

  it("closes an unchanged editor, focus back on its row", async () => {
    await s.openSkill(s.skills.value[1]);
    expect(s.escapeSkills(true)).toBe("handled");
    expect(s.skillDraft.value).toBeNull();
    expect(s.skillFocus.value).toEqual({ to: "row", name: "commit" });
  });

  it("closes an empty new skill, focus back on New skill", () => {
    s.openSkills(true);
    expect(s.escapeSkills(true)).toBe("handled");
    expect(s.skillDraft.value).toBeNull();
    expect(s.skillFocus.value).toEqual({ to: "new" });
  });

  it("closes a read-only skill even when something changed", async () => {
    handlers["_localcode/skills/get"] = () => ({ name: "shared", description: "D.", body: "B.", path: "/h/.agents/skills/shared/SKILL.md", scope: "user", editable: false });
    await s.openSkill(s.skills.value[2]);
    expect(s.escapeSkills(false)).toBe("handled");
    expect(s.skillDraft.value).toBeNull();
  });

  it("keeps a changed draft: blurs a field, otherwise leaves Escape to the page", async () => {
    await s.openSkill(s.skills.value[1]);
    s.editDraft({ body: "New." });
    expect(s.escapeSkills(true)).toBe("blur");
    expect(s.escapeSkills(false)).toBe(false);
    expect(s.skillDraft.value?.body).toBe("New.");
  });

  it("does nothing without an editor", () => {
    expect(s.escapeSkills(false)).toBe(false);
  });
});

describe("readOnlyLine", () => {
  const d = (path: string, extra: Partial<import("./skills").SkillDraft> = {}) => ({ ...s.newDraft("user"), isNew: false, editable: false, name: "foo", path, ...extra });

  it("names the folder mismatch for a .localcode skill", () => {
    expect(s.readOnlyLine(d("C:\\h\\.localcode\\skills\\Foo-old\\SKILL.md"))).toBe("The folder name differs from the skill name. Rename the folder to edit it here.");
  });

  it("keeps the other lines", () => {
    expect(s.readOnlyLine(d("/h/.agents/skills/foo/SKILL.md"))).toBe("Managed outside LocalCode.");
    expect(s.readOnlyLine(d("/h/.agents/skills/bar/SKILL.md"))).toBe("Managed outside LocalCode.");
    expect(s.readOnlyLine(d("/h/.localcode/skills/foo/SKILL.md", { truncated: true }))).toBe("This skill is too large to edit here. Edit SKILL.md directly.");
  });
});
