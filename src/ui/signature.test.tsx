// @vitest-environment jsdom
import { render } from "preact";
import { render as html } from "preact-render-to-string";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodeFrame, decodeTitle } from "./decode";
import { Empty } from "./Empty";
import { Markdown } from "./Markdown";
import { CountUp, Roll } from "./motion";

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
  document.body.classList.remove("no-motion");
});

describe("the decode of a running step's title", () => {
  const TITLE = "Read src/config.ts";

  it("grows from the left: what is revealed is the real text, at most three glyphs run ahead", () => {
    for (const p of [0, 0.1, 0.25, 0.5, 0.8]) {
      const out = decodeFrame(TITLE, p);
      const shown = Math.floor(p * TITLE.length);
      expect(out.slice(0, shown)).toBe(TITLE.slice(0, shown));
      expect(out.length).toBeLessThanOrEqual(Math.min(TITLE.length, shown + 3));
    }
  });

  it("keeps spaces as spaces and lands on the plain text", () => {
    const mid = decodeFrame(TITLE, 0.2);
    expect(mid[4]).toBe(" ");
    expect(decodeFrame(TITLE, 1)).toBe(TITLE);
  });

  it("draws the same frame for the same moment, so a frozen strip is stable", () => {
    expect(decodeFrame(TITLE, 0.4)).toBe(decodeFrame(TITLE, 0.4));
  });

  it("names the row by its real text while the glyphs run, and drops the name when done", () => {
    root.innerHTML = `<div class="step step-tool"><button class="tool-row"><span class="tool-title">Read <span class="tool-target">a.ts</span></span></button></div>`;
    const step = root.firstElementChild as HTMLElement;
    const clock = { playState: "running", effect: { getComputedTiming: () => ({ progress: 0.3 }) }, onfinish: null as null | (() => void) };
    step.animate = (() => clock) as unknown as typeof step.animate;
    decodeTitle(step);
    const row = root.querySelector(".tool-row")!;
    expect(root.querySelector(".tool-title")!.textContent).not.toBe("Read a.ts");
    expect(row.getAttribute("aria-label")).toBe("Read a.ts");
    clock.playState = "finished";
    clock.onfinish!();
    expect(root.querySelector(".tool-title")!.textContent).toBe("Read a.ts");
    expect(row.hasAttribute("aria-label")).toBe(false);
  });

  it("does nothing with motion off: the title stays as it is", () => {
    document.body.classList.add("no-motion");
    root.innerHTML = `<div class="step step-tool"><div class="tool-row"><span class="tool-title">Read <span class="tool-target">a.ts</span></span></div></div>`;
    decodeTitle(root.firstElementChild as HTMLElement);
    expect(root.querySelector(".tool-title")!.textContent).toBe("Read a.ts");
  });
});

describe("the first paragraph of a live answer", () => {
  it("comes in word by word; the words read the same and later blocks are left whole", () => {
    const out = document.createElement("div");
    out.innerHTML = html(<Markdown text={"The crash came from `loadConfig` today.\n\nSecond part."} streaming words />);
    const [first, second] = [...out.querySelectorAll("p")];
    // A piece of code comes in as one word.
    expect([...first.querySelectorAll(".w")].map((w) => w.textContent)).toEqual(["The", "crash", "came", "from", "loadConfig", "today."]);
    expect(first.textContent).toBe("The crash came from loadConfig today.");
    expect(first.classList.contains("words")).toBe(true);
    expect(second.querySelector(".w")).toBeNull();
  });

  it("keeps the words that stay plain when a late backtick or ** re-tokenises the text", async () => {
    await act(() => { render(<Markdown text="The crash came from `loadC" streaming words />, root); });
    const before = [...root.querySelectorAll("p.words .w")];
    const crash = before.find((w) => w.textContent === "crash")!;
    await act(() => { render(<Markdown text="The crash came from `loadConfig` and **then** more" streaming words />, root); });
    const after = [...root.querySelectorAll("p.words .w")];
    // The same element, so it does not blur in a second time.
    expect(after.find((w) => w.textContent === "crash")).toBe(crash);
    expect(root.querySelector("p.words")!.textContent).toBe("The crash came from loadConfig and then more");
    // Each word that arrived is counted once, for the stagger of its batch.
    expect(after.every((w) => (w as HTMLElement).dataset.in === "")).toBe(true);
  });

  it("is plain text otherwise", () => {
    expect(html(<Markdown text="Just a line." />)).not.toContain('class="w"');
  });
});

describe("the empty chat", () => {
  it("greets with one serif accent word and sets the folder as a decorative ghost word", async () => {
    await act(() => { render(<Empty folder="api-server" path="/p/api-server" />, root); });
    const greeting = root.querySelector(".greeting")!;
    expect(greeting.textContent).toBe("What can I help with?");
    expect(greeting.querySelector("em")!.textContent).toBe("help");
    const ghost = root.querySelector(".ghost-word")!;
    expect(ghost.textContent).toBe("api-server");
    expect(ghost.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(root.querySelector(".empty-line")!.getAttribute("title")).toBe("/p/api-server");
  });
});

describe("counters and rolling labels", () => {
  it("show the real value at once with motion off, and follow changes", async () => {
    document.body.classList.add("no-motion");
    const fmt = (n: number) => `${Math.round(n)} tokens`;
    await act(() => { render(<CountUp value={2140} format={fmt} />, root); });
    expect(root.textContent).toBe("2140 tokens");
    await act(() => { render(<CountUp value={4000} format={fmt} />, root); });
    expect(root.textContent).toBe("4000 tokens");
  });

  it("roll a second copy of the label that neither the text nor screen readers repeat", async () => {
    await act(() => { render(<button type="button"><Roll>Allow</Roll></button>, root); });
    expect(root.querySelector("button")!.textContent).toBe("Allow");
    expect(root.querySelector(".roll-inner")!.getAttribute("data-roll")).toBe("Allow");
    await act(() => { render(<button type="button"><Roll><svg class="icon" /></Roll></button>, root); });
    const copies = [...root.querySelectorAll(".roll-inner > span")];
    expect(copies).toHaveLength(2);
    expect(copies[1].getAttribute("aria-hidden")).toBe("true");
  });
});
