import { marked, type Token, type Tokens } from "marked";
import type { ComponentChildren, JSX } from "preact";
import { memo } from "preact/compat";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { showNote } from "../state/ui";
import { copyText } from "./actions";
import { cachedHighlight, highlight } from "./highlight";
import { motionMs } from "./motion";

// At most this many steps of --stagger-word within one batch of arrived words: a long chunk still lands soon.
const WORD_BATCH = 12;

export function openLink(url: string): void {
  if ("__TAURI_INTERNALS__" in window) {
    void import("@tauri-apps/plugin-opener").then((m) => m.openUrl(url)).catch(() => showNote("Could not open the link"));
  } else {
    window.open(url, "_blank", "noopener");
  }
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©" };
// marked leaves entities raw in text tokens; decode once (single pass, so &amp;lt; stays &lt;).
export function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/g, (m, dec, hex, name) => {
    if (name) return Object.hasOwn(NAMED, name) ? NAMED[name] : m;
    const cp = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : m;
  });
}

function safeHref(href: string): string | null {
  try {
    const u = new URL(href);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function CodeBlock({ code, lang, streaming }: { code: string; lang: string; streaming: boolean }) {
  const key = `${lang}\u0000${code}`;
  const [done, setDone] = useState<{ key: string; html: string | undefined } | undefined>(() => {
    const h = lang ? cachedHighlight(code, lang) : undefined;
    return h === undefined ? undefined : { key, html: h };
  });
  // Only use a result computed for exactly this code and language.
  const html = done?.key === key ? done.html : undefined;
  const [copied, setCopied] = useState<"Copied" | "Could not copy" | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!lang || streaming) return;
    const hit = cachedHighlight(code, lang);
    if (hit !== undefined) {
      setDone({ key, html: hit });
      return;
    }
    let live = true;
    // Idle so highlighting never competes with token rendering.
    const run = () => void highlight(code, lang).then((h) => live && setDone({ key, html: h ?? undefined })).catch(() => {});
    const w = window as unknown as { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
    const id = w.requestIdleCallback ? w.requestIdleCallback(run) : window.setTimeout(run, 0);
    return () => {
      live = false;
      if (w.cancelIdleCallback) w.cancelIdleCallback(id);
      else clearTimeout(id);
    };
  }, [code, lang, key, streaming]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    setCopied((await copyText(code)) ? "Copied" : "Could not copy");
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div class="md-code">
      <div class="md-code-head">
        <span class="md-code-lang">{lang}</span>
        <button type="button" class="md-copy" onClick={() => void copy()}>{copied ?? "Copy"}</button>
      </div>
      <pre data-lang={lang}>
        {html !== undefined ? <code dangerouslySetInnerHTML={{ __html: html }} /> : <code>{code}</code>}
      </pre>
    </div>
  );
}

/**
 * A paragraph's inline tokens with its plain text as one span per word (real spaces between), so
 * each word can come in on its own. The words are the paragraph's own children, keyed by where they
 * sit in its source: when a later `**` or backtick re-tokenises the text, the words that stay plain
 * keep their element and do not come in again.
 */
function wordChildren(tokens: Token[] | undefined, base = 0): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  let at = base;
  for (const t of tokens ?? []) {
    if (t.type === "text" && (t as Tokens.Text).tokens) out.push(...wordChildren((t as Tokens.Text).tokens, at));
    else if (t.type === "text") {
      let i = 0;
      for (const part of decodeEntities((t as Tokens.Text).text).split(/(\s+)/)) {
        if (part) out.push(/^\s+$/.test(part) ? " " : <span key={`w${at + i}`} class="w">{part}</span>);
        i += part.length;
      }
    } else out.push(<Inline key={`${t.type}${at}`} t={t} words />);
    at += t.raw.length;
  }
  return out;
}

function inline(tokens: Token[] | undefined): ComponentChildren {
  return (tokens ?? []).map((t, i) => <Inline key={i} t={t} />);
}

// `words`: plain text in word spans (inside the first paragraph of a live answer).
function Inline({ t, words = false }: { t: Token; words?: boolean }): JSX.Element {
  switch (t.type) {
    case "strong": return <strong>{words ? wordChildren((t as Tokens.Strong).tokens) : inline((t as Tokens.Strong).tokens)}</strong>;
    case "em": return <em>{words ? wordChildren((t as Tokens.Em).tokens) : inline((t as Tokens.Em).tokens)}</em>;
    case "del": return <del>{words ? wordChildren((t as Tokens.Del).tokens) : inline((t as Tokens.Del).tokens)}</del>;
    // In a word-by-word paragraph a piece of code comes in as one word.
    case "codespan": return <code class={words ? "md-inline-code w" : "md-inline-code"}>{(t as Tokens.Codespan).text}</code>;
    case "br": return <br />;
    case "link": {
      const l = t as Tokens.Link;
      const href = safeHref(l.href);
      const inner = words ? wordChildren(l.tokens) : inline(l.tokens);
      if (!href) return <>{inner}</>;
      return (
        <a href={href} title={href} onClick={(e) => { e.preventDefault(); openLink(href); }} onAuxClick={(e) => e.preventDefault()}>{inner}</a>
      );
    }
    case "image": return <>{(t as Tokens.Image).text}</>;
    case "text": {
      const x = t as Tokens.Text;
      if (words) return <>{wordChildren([x])}</>;
      if (x.tokens) return <>{inline(x.tokens)}</>;
      return <>{decodeEntities(x.text)}</>;
    }
    case "escape": return <>{decodeEntities((t as Tokens.Escape).text)}</>;
    // html, html and anything unknown: plain text, never markup
    default: return <>{(t as { raw: string }).raw}</>;
  }
}

// Finished blocks keep the same raw text token after token, so skip re-diffing them.
const Block = memo(BlockImpl, (a: BlockProps, b: BlockProps) => a.t.raw === b.t.raw && a.streaming === b.streaming && a.words === b.words);
type BlockProps = { t: Token; streaming: boolean; words?: boolean };

function BlockImpl({ t, streaming, words = false }: BlockProps): JSX.Element | null {
  switch (t.type) {
    case "space": return null;
    case "heading": {
      const h = t as Tokens.Heading;
      const Tag = `h${Math.min(h.depth, 6)}` as "h1";
      return <Tag>{inline(h.tokens)}</Tag>;
    }
    case "paragraph": return words ? <p class="words">{wordChildren((t as Tokens.Paragraph).tokens)}</p> : <p>{inline((t as Tokens.Paragraph).tokens)}</p>;
    case "text": {
      const x = t as Tokens.Text;
      return <p>{x.tokens ? inline(x.tokens) : decodeEntities(x.text)}</p>;
    }
    case "code": {
      const c = t as Tokens.Code;
      return <CodeBlock code={c.text} lang={(c.lang ?? "").split(/\s/)[0]} streaming={streaming} />;
    }
    case "blockquote": return <blockquote>{blocks((t as Tokens.Blockquote).tokens, streaming)}</blockquote>;
    case "hr": return <hr />;
    case "list": {
      const l = t as Tokens.List;
      const items = l.items.map((it, i) => (
        <li key={i}>
          {it.task ? <input type="checkbox" checked={it.checked} disabled /> : null}
          {it.tokens.map((c, j) => (c.type === "text" ? <span key={j}>{inline((c as Tokens.Text).tokens ?? [c])}</span> : <Block key={j} t={c} streaming={streaming} />))}
        </li>
      ));
      return l.ordered ? <ol start={l.start === "" ? undefined : l.start}>{items}</ol> : <ul>{items}</ul>;
    }
    case "table": {
      const tb = t as Tokens.Table;
      return (
        <div class="md-table">
          <table>
            <thead>
              <tr>{tb.header.map((c, i) => <th key={i} style={{ textAlign: tb.align[i] ?? undefined }}>{inline(c.tokens)}</th>)}</tr>
            </thead>
            <tbody>
              {tb.rows.map((r, i) => (
                <tr key={i}>{r.map((c, j) => <td key={j} style={{ textAlign: tb.align[j] ?? undefined }}>{inline(c.tokens)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    // raw html from the model is shown as text
    case "html": return <p>{(t as Tokens.HTML).raw.trim()}</p>;
    default: return <p>{(t as { raw: string }).raw}</p>;
  }
}

function blocks(tokens: Token[], streaming: boolean): ComponentChildren {
  return tokens.map((t, i) => <Block key={i} t={t} streaming={streaming} />);
}

/** `words`: the first block, if a paragraph, comes in word by word (the opening of a live answer). */
export function Markdown({ text, streaming = false, words = false }: { text: string; streaming?: boolean; words?: boolean }): JSX.Element {
  const tokens = useMemo(() => marked.lexer(text, { gfm: true, breaks: false }), [text]);
  // Only the last block is still changing while streaming; earlier code blocks may highlight.
  const last = tokens.length - 1;
  const first = tokens.findIndex((t) => t.type !== "space");
  const root = useRef<HTMLDivElement>(null);
  // Words that just arrived come in one after another, counted from this batch, not the paragraph.
  useLayoutEffect(() => {
    if (!words || !root.current) return;
    const step = motionMs("--stagger-word");
    root.current.querySelectorAll<HTMLElement>("p.words .w:not([data-in])").forEach((w, k) => {
      w.dataset.in = "";
      if (k) w.style.setProperty("--word-delay", `${Math.min(k, WORD_BATCH) * step}ms`);
    });
  });
  return (
    <div class="md" ref={root}>
      {tokens.map((t, i) => <Block key={i} t={t} streaming={streaming && i === last} words={words && i === first && t.type === "paragraph"} />)}
    </div>
  );
}
