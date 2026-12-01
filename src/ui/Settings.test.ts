import { describe, expect, it } from "vitest";
import type { SettingView } from "../acp/types";
import { choiceLabel, desktopHint, sentenceCase, shownSettings } from "./Settings";

const s = (id: string, extra: Partial<SettingView> = {}): SettingView => ({ id, group: "g", label: id, hint: "h", kind: "toggle", value: "on", ...extra });

describe("settings helpers", () => {
  it("writes labels in sentence case", () => {
    expect(sentenceCase("answer length")).toBe("Answer length");
    expect(sentenceCase("")).toBe("");
  });

  it("names the servers and capitalizes other choices", () => {
    expect(choiceLabel("lmstudio")).toBe("LM Studio");
    expect(choiceLabel("ollama")).toBe("Ollama");
    expect(choiceLabel("openai-compatible")).toBe("OpenAI compatible");
    expect(choiceLabel("auto")).toBe("Auto");
  });

  it("drops terminal-only settings", () => {
    expect(shownSettings([s("animations"), s("mouse"), s("bell")]).map((x) => x.id)).toEqual(["animations"]);
  });

  it("drops the terminal's Enter hints from actions", () => {
    expect(desktopHint(s("trusted", { kind: "action", hint: "File changes there need no approval. Enter lists them" }))).toBe("File changes there need no approval");
    expect(desktopHint(s("model", { kind: "action", hint: "Enter picks one from the server" }))).toBe("Pick one of the models on the server");
    expect(desktopHint(s("url", { kind: "text", hint: "Where the server listens" }))).toBe("Where the server listens");
    expect(desktopHint(s("toolMode", { kind: "choice", hint: "auto uses the server tool API" }))).toMatch(/^Auto /);
  });

  it("adds the range to number hints", () => {
    expect(desktopHint(s("temperature", { kind: "number", hint: "Lower is more precise", min: 0, max: 1.5 }))).toBe("Lower is more precise, 0 to 1.5");
  });
});
