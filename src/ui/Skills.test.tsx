// @vitest-environment jsdom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SkillRow } from "../acp/types";

// The page against a fake agent: two editable skills and one that is not, in a trusted folder.
const rows = (): SkillRow[] => [
  { name: "commit", description: "Writes commit messages.", scope: "user", path: "/h/.localcode/skills/commit/SKILL.md", enabled: true, editable: true, warnings: [] },
  { name: "lint", description: "Runs the linter.", scope: "user", path: "/h/.localcode/skills/lint/SKILL.md", enabled: true, editable: true, warnings: [] },
];
let store: SkillRow[] = rows();
let skipped: { path: string; reason: string }[] = [];
const fake = {
  request: vi.fn(async (method: string, p?: any): Promise<any> => {
    if (method === "_localcode/skills/list") return { skills: structuredClone(store), skipped };
    if (method === "_localcode/settings/get") return { groups: ["Agent"], settings: [{ id: "trusted", group: "Agent", label: "trusted", hint: "", kind: "action", value: "1", list: ["/p"] }] };
    if (method === "_localcode/skills/get") {
      const r = store.find((x) => x.name === p.name)!;
      return { name: r.name, description: r.description, body: `Steps for ${r.name}.`, path: r.path, scope: r.scope, editable: r.editable, truncated: false };
    }
    if (method === "_localcode/skills/delete") { store = store.filter((x) => x.name !== p.name); return {}; }
    return {};
  }),
};
vi.mock("../state/app", async (importOriginal) => ({ ...(await importOriginal<typeof import("../state/app")>()), agentClient: () => fake }));

const app = await import("../state/app");
const state = await import("../state/skills");
const { installShortcuts } = await import("../keys");
const { Skills } = await import("./Skills");

let root: HTMLDivElement;
let uninstall: () => void;

/** Lets the fake agent answer and the effects run. */
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T & HTMLElement>(sel);
const buttonNamed = (label: string, scope: ParentNode = root) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label)!;
const press = async (el: Element, key = "Escape") => {
  await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  await settle();
};
const click = async (el: HTMLElement) => { await act(() => { el.click(); }); await settle(); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  await act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const head = (name: string) => $(`.skill-row[data-skill="${name}"] .skill-head`)!;

beforeAll(() => {
  // Leaving animations end at once.
  document.body.classList.add("no-motion");
  uninstall = installShortcuts();
});
afterAll(() => uninstall());

beforeEach(async () => {
  store = rows();
  skipped = [];
  state.skillDraft.value = null;
  app.agentStatus.value = { running: true, error: null };
  app.chats.value = [{ id: "c1", title: "Chat", cwd: "/p", mode: "build", updatedAt: 0 }];
  app.activeId.value = "c1";
  app.page.value = "skills";
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(() => { render(<Skills />, root); });
  await settle();
});
afterEach(() => { render(null, root); root.remove(); });

describe("Escape on the Skills page", () => {
  it("closes an empty new skill from its Name field and goes back to New skill", async () => {
    await click(buttonNamed("New skill"));
    const name = $<HTMLInputElement>(".skill-new .skill-input")!;
    expect(document.activeElement).toBe(name);
    await press(name);
    expect(state.skillDraft.value).toBeNull();
    expect(document.activeElement).toBe($("[data-new-skill]"));
    expect(app.page.value).toBe("skills");
  });

  it("only leaves the field of a changed draft; the next Escape leaves the page and keeps the draft", async () => {
    await click(buttonNamed("New skill"));
    const name = $<HTMLInputElement>(".skill-new .skill-input")!;
    await type(name, "fresh");
    await press(name);
    expect(document.activeElement).not.toBe(name);
    expect(state.skillDraft.value?.name).toBe("fresh");
    expect(app.page.value).toBe("skills");
    await press(document.body);
    expect(app.page.value).toBe("chat");
    expect(state.skillDraft.value?.name).toBe("fresh");
  });

  it("closes an unchanged skill and puts focus back on its row", async () => {
    await click(head("commit"));
    const body = $<HTMLTextAreaElement>(".skill-row.is-open textarea.is-code")!;
    expect(body.value).toBe("Steps for commit.");
    await press(body);
    expect(state.skillDraft.value).toBeNull();
    expect(document.activeElement).toBe(head("commit"));
  });

  it("closes the delete question first, with focus back on Delete", async () => {
    await click(head("commit"));
    await click($("[data-delete]")!);
    expect(root.textContent).toContain("Delete this skill?");
    expect(document.activeElement?.textContent).toBe("Cancel");
    await press(document.activeElement!);
    expect(root.textContent).not.toContain("Delete this skill?");
    expect(document.activeElement).toBe($("[data-delete]"));
    expect(state.skillDraft.value?.name).toBe("commit");
  });
});

describe("the delete question", () => {
  it("Cancel goes back to Delete", async () => {
    await click(head("commit"));
    await click($("[data-delete]")!);
    await click(buttonNamed("Cancel", $(".skill-row.is-open .skill-actions")!));
    expect(document.activeElement).toBe($("[data-delete]"));
  });

  it("a delete moves focus to the next row, after the last one to New skill", async () => {
    await click(head("commit"));
    await click($("[data-delete]")!);
    await click(buttonNamed("Delete", $(".skill-row.is-open .skill-actions")!));
    expect($('[data-skill="commit"]')).toBeNull();
    expect(document.activeElement).toBe(head("lint"));
    await click(head("lint"));
    await click($("[data-delete]")!);
    await click(buttonNamed("Delete", $(".skill-row.is-open .skill-actions")!));
    expect(document.activeElement).toBe($("[data-new-skill]"));
  });
});

describe("opening another row with unsaved changes", () => {
  it("asks first; Keep editing keeps the draft, Discard opens the other row", async () => {
    await click(head("commit"));
    await type($<HTMLTextAreaElement>(".skill-row.is-open textarea.is-code")!, "Changed.");
    await click(head("lint"));
    expect(root.textContent).toContain("Discard your changes?");
    expect($(".skill-row.is-open")?.dataset.skill).toBe("commit");
    expect(document.activeElement?.textContent).toBe("Keep editing");
    await click(buttonNamed("Keep editing"));
    expect(root.textContent).not.toContain("Discard your changes?");
    expect(state.skillDraft.value).toMatchObject({ name: "commit", body: "Changed." });
    expect(document.activeElement?.textContent).toBe("Save");
    await click(head("lint"));
    await click(buttonNamed("Discard"));
    expect($(".skill-row.is-open")?.dataset.skill).toBe("lint");
  });
});

describe("skipped files", () => {
  it("shows one quiet line that opens to the paths and reasons", async () => {
    skipped = [{ path: "/h/.localcode/skills/bad/SKILL.md", reason: "The frontmatter has no closing ---." }, { path: "/h/.localcode/skills/b2/SKILL.md", reason: "No description." }];
    await state.loadSkills("/p");
    await settle();
    const line = buttonNamed("2 skill files could not be read");
    expect(line).toBeTruthy();
    expect(root.textContent).not.toContain("No description.");
    await click(line);
    expect(root.textContent).toContain("/h/.localcode/skills/bad/SKILL.md");
    expect(root.textContent).toContain("No description.");
  });
});
