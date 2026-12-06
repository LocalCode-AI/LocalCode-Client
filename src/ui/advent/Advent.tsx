import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { models, page } from "../../state/app";
import {
  ADVENT_YEAR, addSkill, addSkills, addTheme, doorsOpen, install, loadYear, openedDoors, rememberDoor, setUpAutomation,
  todaysDoor, untilMidnight, year, type Outcome,
} from "../../state/advent";
import { openSkills } from "../../state/skills";
import { copyText } from "../actions";
import { Icon } from "../Icon";
import { motionMs, usePageIn } from "../motion";
import { PageHead } from "../TitleBar";
import { drawCane, drawCard, drawSnow, MONTHS, render, savePng, WEEKDAYS, type Draw } from "./art";
import { Snake, Snowball, Stack } from "./games";
import { ALL_SKILLS, ALL_THEMES, GIFTS, KIND_LABEL, type Action, type Gift } from "./gifts";

// The advent calendar: a house in the snow, four shelves, 24 gifts in a jumble of sizes. A door
// opens each day at midnight; behind it is something for the day with LocalCode, taken with one
// click: a skill, a setting, colours, a game for while the model thinks.

type Tone = "red" | "green" | "candle" | "blue" | "violet" | "rose" | "kraft";
type Look = "gift" | "cross" | "snow";
type Slot = [day: number, w: number, h: number, tone: Tone, look: Look];

// The numbers mixed up, so finding today's door is half the fun.
const SHELVES: Slot[][] = [
  [[5, 2, 62, "green", "cross"], [1, 2, 128, "kraft", "snow"], [13, 1, 108, "red", "gift"], [20, 1, 70, "kraft", "snow"], [18, 2, 60, "green", "cross"], [2, 1, 76, "kraft", "snow"]],
  [[8, 1, 64, "kraft", "snow"], [15, 1, 108, "red", "gift"], [23, 2, 54, "candle", "cross"], [16, 1, 78, "green", "gift"], [9, 1, 118, "candle", "gift"], [24, 2, 138, "red", "cross"]],
  [[11, 1, 120, "candle", "gift"], [6, 2, 128, "green", "cross"], [3, 1, 112, "red", "gift"], [19, 2, 72, "kraft", "snow"], [4, 1, 66, "violet", "gift"], [7, 1, 118, "blue", "gift"]],
  [[14, 1, 74, "rose", "gift"], [22, 1, 70, "violet", "cross"], [12, 2, 64, "red", "cross"], [21, 1, 126, "kraft", "snow"], [17, 1, 76, "blue", "gift"], [10, 1, 96, "candle", "cross"]],
];

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
/** In the dev browser, ?peek opens every door, to check them before their day. */
const peek = () => import.meta.env.DEV && new URLSearchParams(location.search).has("peek");

export function Advent(): JSX.Element {
  const enter = usePageIn();
  const [now, setNow] = useState(() => new Date());
  const [opening, setOpening] = useState<number | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const [nope, setNope] = useState<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const open = peek() ? 24 : doorsOpen(now);
  const today = peek() ? 0 : todaysDoor(now);
  const seen = openedDoors.value;

  const tap = (day: number) => {
    if (day > open) {
      setNope(day);
      setTimeout(() => setNope((n) => (n === day ? null : n)), 1800);
      return;
    }
    if (seen.includes(day)) { setShown(day); return; }
    setOpening(day);
    rememberDoor(day);
    setTimeout(() => { setOpening(null); setShown(day); }, reducedMotion() ? 0 : motionMs("--dur-3"));
  };

  return (
    <section class={`chat advent${enter}`} aria-label="Advent calendar">
      <PageHead>
        <div class="chat-head-title" data-tauri-drag-region>
          <h1 data-tauri-drag-region>Advent</h1>
          <span class="chat-head-folder" data-tauri-drag-region>
            {open === 0 ? "the first door opens on December 1" : `${seen.filter((d) => d <= open).length} of ${open} opened`}
            {open > 0 && open < 24 ? ` · door ${open + 1} in ${untilMidnight(now)}` : ""}
          </span>
        </div>
        <div class="chat-head-tools" data-tauri-drag-region>
          <button type="button" class="icon-button" aria-label="Close the advent calendar" title="Close" onClick={() => (page.value = "chat")}>
            <Icon name="x" />
          </button>
        </div>
      </PageHead>
      <div class="adv-scroll">
        <div class="adv-intro">
          <div class="adv-greet micro">MERRY CHRISTMAS</div>
          <h2>Twenty-four small <em>gifts.</em></h2>
          <p>One door a day until Christmas: a skill, a setting that just works, new colours, or a game for while your model thinks. Each one goes in with a click, and all of it stays on your computer.</p>
        </div>
        <div class="adv-house">
          <Roof />
          <div class="adv-cab">
            <div class="adv-shelves">
              {SHELVES.map((row, r) => (
                <div class="adv-shelf" key={r}>
                  {row.map(([day, w, h, tone, look]) => (
                    <Door key={day} day={day} w={w} h={h} tone={tone} look={look} nope={nope === day} onTap={() => tap(day)}
                      state={day > open ? "locked" : opening === day ? "opening" : seen.includes(day) ? "open" : day === today ? "today" : "ready"} />
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div class="adv-ground" aria-hidden="true" />
        </div>
      </div>
      <DoorDialog day={shown} open={open} onClose={() => setShown(null)} onGo={(d) => { rememberDoor(d); setShown(d); }} />
    </section>
  );
}

/* ── The house ───────────────────────────────────────────────────────────── */

function Roof(): JSX.Element {
  return (
    <div class="adv-roof" aria-hidden="true">
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none" class="adv-roof-shape">
        <defs>
          <linearGradient id="adv-roof" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#1C2B47" /><stop offset="1" stop-color="#132037" />
          </linearGradient>
        </defs>
        <path d="M20 196 L500 18 L980 196 Z" fill="url(#adv-roof)" stroke="#2A3A5A" stroke-width="2" vector-effect="non-scaling-stroke" />
        <path d="M6 200 L500 6 L994 200 L962 200 L948 214 L936 200 L760 132 L748 148 L736 124 L500 32 L300 110 L288 128 L276 104 L64 188 L52 206 L40 194 Z" fill="#EEF4FC" />
      </svg>
      <div class="adv-wreath">
        <span class="adv-wreath-ring" />
        <span class="adv-wreath-l">
          <svg viewBox="0 0 22 22" width="30" height="30" shape-rendering="crispEdges"><rect x="5" y="2" width="2" height="18" fill="currentColor" /><rect x="5" y="18" width="11" height="2" fill="currentColor" /></svg>
        </span>
        <span class="adv-wreath-bow" />
      </div>
      <div class="adv-sign"><span>24 DAYS OF LOCALCODE</span></div>
    </div>
  );
}

type DoorState = "locked" | "ready" | "today" | "opening" | "open";

function Door({ day, w, h, tone, look, state, nope, onTap }: {
  day: number; w: number; h: number; tone: Tone; look: Look; state: DoorState; nope: boolean; onTap: () => void;
}): JSX.Element {
  const gift = GIFTS[day - 1];
  const label = state === "locked" ? `Door ${day}, opens on December ${day}` : `Door ${day}${state === "open" ? `, opened: ${gift.title}` : ", ready to open"}`;
  return (
    <div class={`adv-slot${w === 1 ? " is-narrow" : ""}`} style={{ "--w": w }}>
      <button type="button" class={`adv-gift t-${tone} l-${look} is-${state}${nope ? " is-nope" : ""}`} style={{ "--h": `${h}px` }}
        onClick={onTap} aria-label={label} title={state === "locked" ? undefined : gift.title}>
        <span class="g-halo" />
        <span class="g-box"><span class="g-glow" /></span>
        <span class="g-lid">{look === "snow" ? <span class="g-snow" /> : <span class="g-bow"><i /><i /></span>}</span>
        {state === "opening" && !reducedMotion() ? <span class="g-sparks">{Array.from({ length: 8 }, (_, i) => <i key={i} style={{ "--a": `${i * 45 + 10}deg` }} />)}</span> : null}
        <span class="g-num">{day}{state === "open" ? <Icon name="check" size={10} /> : null}</span>
        {nope ? <span class="g-tip" role="status">Opens on December {day}</span> : null}
      </button>
    </div>
  );
}

/* ── Behind a door ───────────────────────────────────────────────────────── */

function DoorDialog({ day, open, onClose, onGo }: { day: number | null; open: number; onClose: () => void; onGo: (d: number) => void }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  const [shownDay, setShownDay] = useState<number | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d || day === null) return;
    setShownDay(day);
    setClosing(false);
    if (!d.open) d.showModal();
    // The keys go to the door, wherever the focus was before.
    if (!d.contains(document.activeElement)) d.focus();
  }, [day]);
  const close = useCallback(() => {
    setClosing(true);
    setTimeout(() => { ref.current?.close(); setClosing(false); onClose(); }, reducedMotion() ? 0 : motionMs("--dur-out-2"));
  }, [onClose]);
  const gift = shownDay ? GIFTS[shownDay - 1] : null;
  return (
    <dialog ref={ref} tabIndex={-1} class={`adv-dlg${closing ? " is-closing" : ""}`} aria-labelledby="adv-dlg-title"
      onCancel={(e) => { e.preventDefault(); close(); }}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      {gift ? (
        <div class="adv-dlg-in" key={gift.day}>
          <header class="adv-dlg-head">
            <div class="adv-dlg-day">{gift.day}</div>
            <div>
              <div class="micro adv-kind">{KIND_LABEL[gift.kind].toUpperCase()} · DECEMBER {gift.day}</div>
              <h2 id="adv-dlg-title">{gift.title}</h2>
              <p>{gift.line}</p>
            </div>
            <button type="button" class="icon-button adv-x" aria-label="Close" onClick={close}><Icon name="x" /></button>
          </header>
          <div class="adv-dlg-body">
            <GiftBody gift={gift} />
          </div>
          <footer class="adv-dlg-foot">
            {gift.day > 1 ? <button type="button" class="button-quiet" onClick={() => onGo(gift.day - 1)}><Icon name="back" />Door {gift.day - 1}</button> : <span />}
            {gift.day < open
              ? <button type="button" class="button-quiet" onClick={() => onGo(gift.day + 1)}>Door {gift.day + 1}<Icon name="forward" /></button>
              : <span class="micro adv-soon">{gift.day < 24 ? "MORE TOMORROW" : "MERRY CHRISTMAS"}</span>}
          </footer>
        </div>
      ) : null}
    </dialog>
  );
}

function GiftBody({ gift }: { gift: Gift }): JSX.Element {
  const s = gift.special;
  return (
    <>
      {s === "snake" ? <Snake /> : null}
      {s === "snowball" ? <Snowball /> : null}
      {s === "stack" ? <Stack /> : null}
      {s === "wallpaper-snow" ? <Wallpaper draw={drawSnow} name="l-in-the-snow" sizes={[DESKTOP, PHONE]} /> : null}
      {s === "year" ? <YearInCode /> : null}
      {gift.action ? <ActionCard action={gift.action} /> : null}
      {gift.notes.length ? (
        <ul class="adv-notes">
          {gift.notes.map((n, i) => <li key={i}><p>{n.text}</p>{n.code ? <CodeLine text={n.code} /> : null}</li>)}
        </ul>
      ) : null}
      {s === "wallpaper-cane" ? <><h3 class="adv-sub">And for your phone</h3><Wallpaper draw={drawCane} name="candy-cane" sizes={[PHONE, DESKTOP]} /></> : null}
      {s === "year" ? <AllAtOnce /> : null}
    </>
  );
}

/** A button that does the gift, then says what happened. */
function Take({ label, run, disabled, after }: { label: string; run: () => Promise<Outcome> | Outcome; disabled?: boolean; after?: ComponentChildren }): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Outcome | null>(null);
  return (
    <div class="adv-take">
      <button type="button" class="button-primary" disabled={busy || disabled || out?.ok === true} onClick={async () => {
        setBusy(true);
        const r = await run();
        setBusy(false);
        setOut(r);
      }}>
        {out?.ok ? <><Icon name="check" />Done</> : busy ? "Working…" : <><Icon name="gift" />{label}</>}
      </button>
      {out ? <p class={`adv-out${out.ok ? "" : " is-error"}`} role="status">{out.text}</p> : null}
      {out?.ok && after ? after : null}
    </div>
  );
}

function ActionCard({ action }: { action: Action }): JSX.Element {
  if (action.kind === "skill") {
    const md = `---\nname: ${action.skill.name}\ndescription: ${action.skill.description}\n---\n\n${action.skill.body}`;
    return (
      <div class="adv-card">
        <p class="adv-card-what">Adds the skill <b>{action.skill.name}</b> to your skills, for every project.</p>
        <Folded text={md} name="SKILL.md" />
        <Take label="Add to my skills" run={() => addSkill(action.skill)}
          after={<button type="button" class="button-quiet adv-link" onClick={() => openSkills()}>Open Skills</button>} />
      </div>
    );
  }
  if (action.kind === "theme") {
    const colors = (JSON.parse(action.theme.text) as { colors: Record<string, string> }).colors;
    return (
      <div class="adv-card">
        <div class="adv-swatches" aria-hidden="true">{Object.entries(colors).map(([k, v]) => <span key={k} style={{ background: v }} title={k} />)}</div>
        <p class="adv-card-what">Adds <b>{action.theme.name}</b> to your themes and puts it on.</p>
        <Take label="Add and use it" run={() => addTheme(action.theme)} />
      </div>
    );
  }
  if (action.kind === "automation") {
    return (
      <div class="adv-card">
        <p class="adv-card-what">An automation <b>{action.name}</b>, on weekdays at {action.time}: <i>{action.prompt}</i> Allowed without asking: <code>{action.allow}</code>.</p>
        <div class="adv-take">
          <button type="button" class="button-primary" onClick={() => setUpAutomation(action)}><Icon name="clock" />Set it up</button>
          <p class="adv-out">Opens Automations with everything filled in. Pick your project folder and save.</p>
        </div>
      </div>
    );
  }
  return <InstallCard action={action} />;
}

function InstallCard({ action }: { action: Extract<Action, { kind: "install" }> }): JSX.Element {
  const list = models.value;
  const [from, setFrom] = useState(list?.current ?? "");
  const [db, setDb] = useState("");
  const ollama = list?.provider === "ollama";
  return (
    <div class="adv-card">
      <p class="adv-card-what">What changes in your settings, next to what you have:</p>
      <Folded text={action.changes} name={action.needs === "model" ? "Ollama" : "config.json"} />
      {action.needs === "model" ? (
        ollama ? (
          <label class="adv-field">
            <span>Start from</span>
            <select value={from} onChange={(e) => setFrom(e.currentTarget.value)}>
              {(list?.models ?? []).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
        ) : <p class="adv-out is-error">Your server is not Ollama. The Modelfile below does the same by hand.</p>
      ) : null}
      {action.needs === "db" ? (
        <div class="adv-field">
          <span>Database</span>
          <button type="button" class="button-quiet" onClick={async () => {
            const { open } = await import("@tauri-apps/plugin-dialog");
            const p = await open({ multiple: false, directory: false, title: "Pick the SQLite database", filters: [{ name: "SQLite", extensions: ["db", "sqlite", "sqlite3"] }] });
            if (typeof p === "string") setDb(p);
          }}>{db ? db.split(/[\\/]/).pop() : "Pick the file"}</button>
        </div>
      ) : null}
      <Take label="Install" disabled={(action.needs === "model" && (!ollama || !from)) || (action.needs === "db" && !db)}
        run={() => install(action.gift, { ...(action.needs === "model" ? { from } : {}), ...(action.needs === "db" ? { dbPath: db } : {}) })} />
    </div>
  );
}

function Folded({ text, name }: { text: string; name: string }): JSX.Element {
  const [more, setMore] = useState(false);
  const lines = text.split("\n").length;
  const long = lines > 10;
  return (
    <div class="adv-file">
      <div class="adv-file-head"><span class="micro">{name}</span><CopyButton text={text} /></div>
      <pre class={long && !more ? "is-folded" : undefined}>{text}</pre>
      {long ? <button type="button" class="adv-more" onClick={() => setMore(!more)}>{more ? "Show less" : `Show all ${lines} lines`}</button> : null}
    </div>
  );
}

function CopyButton({ text }: { text: string }): JSX.Element {
  const [done, setDone] = useState(false);
  return (
    <button type="button" class="adv-copy" onClick={async () => { if (await copyText(text)) { setDone(true); setTimeout(() => setDone(false), 1600); } }}>
      <Icon name={done ? "check" : "copy"} size={14} />{done ? "Copied" : "Copy"}
    </button>
  );
}

function CodeLine({ text }: { text: string }): JSX.Element {
  return <div class="adv-code"><code>{text}</code><CopyButton text={text} /></div>;
}

/* ── Pictures ────────────────────────────────────────────────────────────── */

const DESKTOP = { label: "Desktop, 4K", w: 3840, h: 2160 };
const PHONE = { label: "Phone", w: 1290, h: 2796 };

function Wallpaper({ draw, name, sizes }: { draw: Draw; name: string; sizes: Array<{ label: string; w: number; h: number }> }): JSX.Element {
  const first = sizes[0];
  const preview = useRef<HTMLCanvasElement>(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<Outcome | null>(null);
  useEffect(() => {
    const c = preview.current;
    if (!c) return;
    const scale = 640 / Math.max(first.w, first.h);
    const w = Math.round(first.w * scale), h = Math.round(first.h * scale);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = w * dpr; c.height = h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    draw(ctx, w, h);
  }, [draw, first]);
  return (
    <div class="adv-wall">
      <canvas ref={preview} class={first.h > first.w ? "is-tall" : undefined} role="img" aria-label="Preview of the wallpaper" />
      <div class="adv-row">
        {sizes.map((s) => (
          <button key={s.label} type="button" class="button-quiet" disabled={!!busy} onClick={() => {
            setBusy(s.label);
            setTimeout(async () => {
              const r = await savePng(render(draw, s.w, s.h), `localcode-${name}-${s.w}x${s.h}.png`);
              setBusy("");
              if (r) setNote(r.ok ? { ok: true, text: r.path ? `Saved to ${r.path}` : "Saved." } : { ok: false, text: r.error });
            }, 30);
          }}>
            <Icon name="download" />{busy === s.label ? "Drawing…" : `${s.label} (${s.w} × ${s.h})`}
          </button>
        ))}
      </div>
      {note ? <p class={`adv-out${note.ok ? "" : " is-error"}`} role="status">{note.text}</p> : null}
    </div>
  );
}

function YearInCode(): JSX.Element {
  const y = year.value;
  const card = useRef<HTMLCanvasElement>(null);
  const [note, setNote] = useState<Outcome | null>(null);
  useEffect(() => { if (!y.stats && !y.loading) void loadYear(); }, []);
  useEffect(() => {
    const c = card.current;
    if (!c || !y.stats?.commits) return;
    c.width = 1200; c.height = 675;
    const ctx = c.getContext("2d")!;
    const go = () => drawCard(ctx, y.stats!);
    go();
    document.fonts?.ready.then(go).catch(() => undefined);
  }, [y.stats]);
  if (y.loading) return <p class="adv-out">Reading your commits of {ADVENT_YEAR}…</p>;
  if (y.error) return <p class="adv-out is-error">{y.error}</p>;
  const s = y.stats;
  if (!s) return <p class="adv-out">…</p>;
  if (!s.commits) {
    return <p class="adv-out">No commits of yours from {ADVENT_YEAR} in the projects you opened in LocalCode. Your card shows up here once there are.</p>;
  }
  return (
    <div class="adv-year">
      <p class="adv-card-what">
        From your own commits in {s.projects.length === 1 ? s.projects[0] : `${s.projects.length} projects`}, read on this computer.
        Your busiest month was {MONTHS[s.month]}, and you liked {WEEKDAYS[s.weekday]} best.
      </p>
      <canvas ref={card} class="adv-card-img" role="img" aria-label={`${s.commits} commits on ${s.days} days in ${s.year}`} />
      <div class="adv-row">
        <button type="button" class="button-primary" onClick={async () => {
          const c = card.current;
          if (!c) return;
          const r = await savePng(c, `my-${s.year}-in-code.png`);
          if (r) setNote(r.ok ? { ok: true, text: r.path ? `Saved to ${r.path}` : "Saved." } : { ok: false, text: r.error });
        }}><Icon name="download" />Save the card</button>
      </div>
      {note ? <p class={`adv-out${note.ok ? "" : " is-error"}`} role="status">{note.text}</p> : null}
    </div>
  );
}

function AllAtOnce(): JSX.Element {
  return (
    <div class="adv-card adv-all">
      <h3 class="adv-sub">Every skill and theme at once</h3>
      <p class="adv-card-what">The nine skills and the three themes of the calendar, for the doors you skipped. Settings from the other doors stay one by one, since each changes how the agent works.</p>
      <Take label="Add them all" run={async () => {
        const r = await addSkills(ALL_SKILLS);
        if (!r.ok) return r;
        // Polar Night last, so the one that ends up on is the winter one.
        for (const t of ALL_THEMES.filter((x) => x.name !== "Polar Night")) addTheme(t);
        const last = addTheme(ALL_THEMES.find((x) => x.name === "Polar Night")!);
        return last.ok ? { ok: true, text: `${r.text} The themes are in Settings, Appearance; Polar Night is on.` } : last;
      }} />
    </div>
  );
}
