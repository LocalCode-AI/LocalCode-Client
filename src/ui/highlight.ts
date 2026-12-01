import type { HLJSApi } from "highlight.js";

// highlight.js is a lazy chunk: only loaded when the first code block wants colour.
let loading: Promise<HLJSApi> | null = null;
const cache = new Map<string, string>();
const CACHE_MAX = 200;

const MAX_CHARS = 20_000;
const SUPPORTED = new Set(["typescript", "javascript", "json", "bash", "python", "rust", "go", "css", "xml", "diff", "yaml", "markdown"]);
const ALIASES = new Map<string, string>(Object.entries({ ts: "typescript", js: "javascript", sh: "bash", shell: "bash", py: "python", rs: "rust", html: "xml", yml: "yaml", md: "markdown" }));

function load(): Promise<HLJSApi> {
  loading ??= (async () => {
    const [core, ts, js, json, bash, python, rust, go, css, xml, diff, yaml, markdown] = await Promise.all([
      import("highlight.js/lib/core"),
      import("highlight.js/lib/languages/typescript"),
      import("highlight.js/lib/languages/javascript"),
      import("highlight.js/lib/languages/json"),
      import("highlight.js/lib/languages/bash"),
      import("highlight.js/lib/languages/python"),
      import("highlight.js/lib/languages/rust"),
      import("highlight.js/lib/languages/go"),
      import("highlight.js/lib/languages/css"),
      import("highlight.js/lib/languages/xml"),
      import("highlight.js/lib/languages/diff"),
      import("highlight.js/lib/languages/yaml"),
      import("highlight.js/lib/languages/markdown"),
    ]);
    const hljs = core.default;
    hljs.registerLanguage("typescript", ts.default);
    hljs.registerLanguage("javascript", js.default);
    hljs.registerLanguage("json", json.default);
    hljs.registerLanguage("bash", bash.default);
    hljs.registerLanguage("python", python.default);
    hljs.registerLanguage("rust", rust.default);
    hljs.registerLanguage("go", go.default);
    hljs.registerLanguage("css", css.default);
    hljs.registerLanguage("xml", xml.default);
    hljs.registerLanguage("diff", diff.default);
    hljs.registerLanguage("yaml", yaml.default);
    hljs.registerLanguage("markdown", markdown.default);
    return hljs;
  })();
  return loading;
}

/** Cached result for code+lang, if highlighted before. */
export function cachedHighlight(code: string, lang: string): string | undefined {
  return cache.get(`${lang}\0${code}`);
}

/** Returns hljs HTML (input is escaped by hljs) or null when the language is unknown. */
export async function highlight(code: string, lang: string): Promise<string | null> {
  if (code.length > MAX_CHARS) return null;
  const key = `${lang}\0${code}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const lower = lang.toLowerCase();
  const name = ALIASES.get(lower) ?? lower;
  // Own allow-list: hljs.getLanguage does a plain object lookup ("constructor" would pass).
  if (!SUPPORTED.has(name)) return null;
  const hljs = await load();
  const html = hljs.highlight(code, { language: name, ignoreIllegals: true }).value;
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, html);
  return html;
}
