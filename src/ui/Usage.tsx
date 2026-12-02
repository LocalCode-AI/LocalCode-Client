import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { UsageDay, UsageReport } from "../acp/types";
import { page } from "../state/app";
import {
  axisLabel, compact, dayLabel, duration, isEmpty, KIND_LABEL, loadUsage, niceMax, RANGE_LABEL, setUsageRange, speed,
  USAGE_RANGES, usageError, usageLoading, usageNotes, usageRange, usageReport,
} from "../state/usage";
import { Ghost } from "./Empty";
import { Icon } from "./Icon";
import { CountUp, usePageIn } from "./motion";
import { Segments } from "./Segments";
import { PageHead } from "./TitleBar";

// What LocalCode counted on this computer: a row of figures, tokens per day as columns, the speed
// of each model and the tools as ranked bars. One ink for every mark (the context breakdown's),
// blue only for today and the column in focus: colour here means "now", never a series. Every
// chart has its table, and every mark answers to the pointer and to the keyboard.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Usage(): JSX.Element {
  const enter = usePageIn();
  const r = usageReport.value;
  const range = usageRange.value;
  const error = usageError.value;
  const loading = usageLoading.value;
  // Opened some other way than openUsage (a reload, a test): ask once.
  useEffect(() => { if (!usageReport.peek() && !usageLoading.peek()) void loadUsage(); }, []);
  return (
    <section class={`chat usage${enter}`} aria-label="Usage">
      <PageHead>
        <div class="chat-head-title" data-tauri-drag-region>
          <h1 data-tauri-drag-region>Usage</h1>
          <span class="chat-head-folder" data-tauri-drag-region>counted on this computer</span>
        </div>
        <div class="chat-head-tools" data-tauri-drag-region>
          <button type="button" class="icon-button" aria-label="Close usage" title="Close usage" onClick={() => (page.value = "chat")}>
            <Icon name="x" />
          </button>
        </div>
      </PageHead>
      {/* One row above everything it scopes: the range. */}
      <div class="us-filters">
        <span id="us-range" class="micro">Range</span>
        <Segments choices={[...USAGE_RANGES]} cur={range} labelId="us-range" pick={(c) => setUsageRange(c as typeof range)} labelOf={(c) => RANGE_LABEL[c as typeof range]} />
      </div>
      {!r ? (
        <div class="empty us-empty">
          <Ghost word="Usage" />
          <p class="empty-line">{error ?? (loading ? "Counting…" : "")}</p>
        </div>
      ) : isEmpty(r) ? (
        <div class="empty us-empty" aria-busy={loading}>
          <Ghost word="Usage" />
          <p class="empty-line">Nothing counted in this time yet. Numbers show here once a chat has run.</p>
          {range !== "30d" ? (
            <div class="empty-examples">
              <button type="button" class="example" onClick={() => setUsageRange("30d")}>Show the last 30 days</button>
            </div>
          ) : null}
        </div>
      ) : (
        <div class="scroll">
          {/* A newer report on its way: this one stays, quieter, so nothing jumps. */}
          <div class={`us-page${loading ? " is-loading" : ""}`} aria-busy={loading}>
            {error ? <p class="us-error" role="alert">{error}</p> : null}
            <Figures r={r} />
            {r.range !== "today" && r.totals.turns > 0 ? <DaysCard r={r} /> : null}
            <div class="us-pair">
              <SpeedCard r={r} />
              <ToolsCard r={r} />
            </div>
            <ChatsCard r={r} />
            <ul class="us-notes">
              {usageNotes(r).map((n) => <li key={n}>{n}</li>)}
              {r.totals.tokensIn === null && r.totals.turns > 0 ? <li>The model server did not report how many prompt tokens it read.</li> : null}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}

// ── Figures ───────────────────────────────────────────────────────────────────

function Figure({ label, value, format, sub, i }: { label: string; value: number; format: (n: number) => string; sub?: string; i: number }): JSX.Element {
  return (
    <li class="us-figure" style={{ "--i": i }}>
      <span class="us-figure-label">{label}</span>
      <span class="us-figure-value"><CountUp value={value} format={format} /></span>
      {sub ? <span class="us-figure-sub">{sub}</span> : null}
    </li>
  );
}

function Figures({ r }: { r: UsageReport }): JSX.Element {
  const t = r.totals;
  const time = r.turnTime;
  let i = 0;
  return (
    <ul class="us-figures" aria-label="Totals">
      <Figure i={i++} label="Turns" value={t.turns} format={compact} sub={time ? `${duration(time.totalMs)} working` : undefined} />
      <Figure i={i++} label="Tokens out" value={t.tokensOut} format={compact} sub="written by the model" />
      {t.tokensIn !== null ? <Figure i={i++} label="Tokens in" value={t.tokensIn} format={compact} sub="read by the model" /> : null}
      {time ? <Figure i={i++} label="Median turn" value={time.medianMs} format={duration} sub={`longest ${duration(time.longestMs)}`} /> : null}
      <Figure i={i++} label="Files changed" value={r.files.files} format={compact} sub={r.files.files ? `+${r.files.added} -${r.files.removed} lines` : undefined} />
    </ul>
  );
}

// ── Cards ─────────────────────────────────────────────────────────────────────

/** A card of ink with its title and the switch between the chart and its table. */
function Card({ id, title, note, table, setTable, i, children }: {
  id: string; title: string; note?: string; table: boolean | null; setTable: (on: boolean) => void; i: number; children: ComponentChildren;
}): JSX.Element {
  return (
    <section class="us-card" aria-labelledby={`us-${id}`} style={{ "--i": i }}>
      <header class="us-card-head">
        <h2 id={`us-${id}`} class="us-card-title">{title}</h2>
        {note ? <span class="us-card-note micro">{note}</span> : null}
        {table !== null ? (
          <button type="button" class="us-view" aria-pressed={table} onClick={() => setTable(!table)}>
            {table ? "Chart" : "Table"}
          </button>
        ) : null}
      </header>
      {children}
    </section>
  );
}

function DaysCard({ r }: { r: UsageReport }): JSX.Element {
  const [table, setTable] = useState(false);
  const hasIn = r.days.some((d) => d.tokensIn !== null);
  const today = r.days.length - 1;
  return (
    <Card id="days" title="Tokens per day" note={RANGE_LABEL[r.range].toLowerCase()} table={table} setTable={setTable} i={1}>
      {table ? (
        <table class="us-table">
          <thead><tr><th scope="col">Day</th><th scope="col">Turns</th><th scope="col">Tokens out</th>{hasIn ? <th scope="col">Tokens in</th> : null}</tr></thead>
          <tbody>
            {r.days.map((d) => (
              <tr key={d.day}><th scope="row">{dayLabel(d.day)}</th><td>{d.turns}</td><td>{d.tokensOut.toLocaleString("en-US")}</td>{hasIn ? <td>{d.tokensIn === null ? "" : d.tokensIn.toLocaleString("en-US")}</td> : null}</tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div class="us-multiples">
          {/* Two measures of very different size: two charts on their own axes, never one with two. */}
          <Columns label="Written by the model" unit="tokens out" days={r.days} value={(d) => d.tokensOut} today={today} axis={!hasIn} />
          {hasIn ? <Columns label="Read by the model" unit="tokens in" days={r.days} value={(d) => d.tokensIn ?? 0} today={today} axis /> : null}
        </div>
      )}
    </Card>
  );
}

/**
 * Columns from one baseline, one per day, on a hairline grid with a clean top. The whole slot of a
 * day takes the pointer and the focus (arrow keys move it), and a tip above shows its numbers.
 */
function Columns({ label, unit, days, value, today, axis }: {
  label: string; unit: string; days: UsageDay[]; value: (d: UsageDay) => number; today: number; axis: boolean;
}): JSX.Element {
  const values = days.map(value);
  const top = niceMax(Math.max(...values));
  const [hover, setHover] = useState<number | null>(null);
  const [focus, setFocus] = useState(today);
  const slots = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (e: KeyboardEvent, i: number) => {
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? days.length - 1 : null;
    if (to === null || to < 0 || to >= days.length) return;
    e.preventDefault();
    setFocus(to);
    slots.current[to]?.focus();
  };
  const tip = hover === null ? null : days[hover];
  const edge = hover === null ? "" : hover < days.length / 6 ? " is-start" : hover > (days.length * 5) / 6 ? " is-end" : "";
  return (
    <figure class="us-chart">
      <figcaption class="us-chart-label">{label}</figcaption>
      <div class="us-plot" style={{ "--n": days.length }} onPointerLeave={() => setHover(null)}>
        <div class="us-grid" aria-hidden="true">
          <span class="us-gridline" style={{ "--at": 1 }}><span class="us-tick">{compact(top)}</span></span>
          <span class="us-gridline" style={{ "--at": 0.5 }}><span class="us-tick">{compact(top / 2)}</span></span>
          <span class="us-gridline is-base" style={{ "--at": 0 }}><span class="us-tick">0</span></span>
        </div>
        <div class="us-cols" role="group" aria-label={`${label}, ${unit} per day`}>
          {days.map((d, i) => (
            <button
              key={d.day} ref={(el) => { slots.current[i] = el; }} type="button"
              class={`us-col${i === today ? " is-today" : ""}${i === hover ? " is-hover" : ""}`}
              tabIndex={i === focus ? 0 : -1}
              aria-label={`${dayLabel(d.day)}: ${values[i].toLocaleString("en-US")} ${unit}, ${plural(d.turns, "turn")}`}
              onPointerEnter={() => setHover(i)} onFocus={() => { setFocus(i); setHover(i); }} onBlur={() => setHover(null)}
              onKeyDown={(e) => move(e, i)}
            >
              {values[i] > 0 ? <span class="us-bar" style={{ height: `${(values[i] / top) * 100}%`, "--i": Math.min(i, 12) }} /> : null}
            </button>
          ))}
        </div>
        {tip ? (
          <div class={`us-tip${edge}`} style={{ "--x": (hover! + 0.5) / days.length }} aria-hidden="true">
            <strong>{compact(values[hover!])}</strong> <span>{unit}</span>
            <span class="us-tip-sub">{dayLabel(tip.day)}, {plural(tip.turns, "turn")}</span>
          </div>
        ) : null}
      </div>
      {axis ? (
        <div class="us-axis" style={{ "--n": days.length }} aria-hidden="true">
          {days.map((d, i) => <span key={d.day} class={i === today ? "is-today" : undefined}>{axisLabel(d.day, i, days.length)}</span>)}
        </div>
      ) : null}
    </figure>
  );
}

interface BarRow { key: string; label: string; value: number; shown: string; detail?: string; tip?: string[] }

/** Ranked bars on one baseline: the name, the bar, its value at the tip; the tip lists the parts. */
function Bars({ rows, label }: { rows: BarRow[]; label: string }): JSX.Element {
  const max = Math.max(...rows.map((r) => r.value), 0);
  const [hover, setHover] = useState<string | null>(null);
  return (
    <ul class="us-bars" aria-label={label} onPointerLeave={() => setHover(null)}>
      {rows.map((r, i) => (
        <li
          key={r.key} class={`us-row${hover === r.key ? " is-hover" : ""}`} tabIndex={0}
          aria-label={`${r.label}: ${r.shown}${r.detail ? `, ${r.detail}` : ""}`}
          onPointerEnter={() => setHover(r.key)} onFocus={() => setHover(r.key)} onBlur={() => setHover(null)}
        >
          <span class="us-row-label">{r.label}</span>
          <span class="us-track" aria-hidden="true">
            {r.value > 0 ? <span class="us-fill" style={{ transform: `scaleX(${max ? r.value / max : 0})`, "--i": i }} /> : null}
          </span>
          <span class="us-row-value">{r.shown}</span>
          {r.detail ? <span class="us-row-detail">{r.detail}</span> : null}
          {hover === r.key && r.tip?.length ? (
            <span class="us-tip us-row-tip" aria-hidden="true">
              {r.tip.map((t) => <span key={t}>{t}</span>)}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function SpeedCard({ r }: { r: UsageReport }): JSX.Element {
  const [table, setTable] = useState(false);
  const fast = r.models.filter((m) => m.medianTokensPerSec !== null).sort((a, b) => b.medianTokensPerSec! - a.medianTokensPerSec!);
  return (
    <Card id="speed" title="Speed by model" note="median" table={r.models.length ? table : null} setTable={setTable} i={2}>
      {table ? (
        <table class="us-table">
          <thead><tr><th scope="col">Model</th><th scope="col">Turns</th><th scope="col">Tokens out</th><th scope="col">Median speed</th></tr></thead>
          <tbody>
            {r.models.map((m) => (
              <tr key={m.model ?? ""}>
                <th scope="row">{m.model ?? "not recorded"}</th><td>{m.turns}</td><td>{m.tokensOut.toLocaleString("en-US")}</td>
                <td>{m.medianTokensPerSec === null ? "" : speed(m.medianTokensPerSec)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : fast.length ? (
        <Bars label="Median tokens per second by model" rows={fast.map((m) => ({
          key: m.model ?? "", label: m.model ?? "not recorded", value: m.medianTokensPerSec!, shown: speed(m.medianTokensPerSec!),
          detail: `${plural(m.turns, "turn")}, ${compact(m.tokensOut)} tokens out`,
        }))} />
      ) : (
        <p class="us-none">No turn in this time kept its speed.</p>
      )}
    </Card>
  );
}

function ToolsCard({ r }: { r: UsageReport }): JSX.Element {
  const [table, setTable] = useState(false);
  const failed = r.kinds.reduce((n, k) => n + k.failed, 0);
  return (
    <Card id="tools" title="Tools" note={failed ? `${failed} failed` : undefined} table={r.tools.length ? table : null} setTable={setTable} i={3}>
      {table ? (
        <table class="us-table">
          <thead><tr><th scope="col">Tool</th><th scope="col">Kind</th><th scope="col">Calls</th><th scope="col">Failed</th></tr></thead>
          <tbody>
            {r.tools.map((t) => <tr key={t.tool}><th scope="row" class="mono">{t.tool}</th><td>{KIND_LABEL[t.kind]}</td><td>{t.calls}</td><td>{t.failed || ""}</td></tr>)}
          </tbody>
        </table>
      ) : r.kinds.length ? (
        <Bars label="Tool calls by kind" rows={r.kinds.map((k) => {
          const tools = r.tools.filter((t) => t.kind === k.kind);
          return {
            key: k.kind, label: KIND_LABEL[k.kind], value: k.calls, shown: String(k.calls),
            detail: tools.slice(0, 2).map((t) => t.tool).join(", ") + (tools.length > 2 ? `, ${tools.length - 2} more` : ""),
            tip: tools.slice(0, 8).map((t) => `${t.tool}  ${t.calls}${t.failed ? `, ${t.failed} failed` : ""}`),
          };
        })} />
      ) : (
        <p class="us-none">No tool ran in this time.</p>
      )}
    </Card>
  );
}

function ChatsCard({ r }: { r: UsageReport }): JSX.Element | null {
  const all: Array<[string, number]> = [
    ["Code", r.chats.code], ["Chat", r.chats.chat], ["Terminal", r.chats.terminal],
    ...r.agents.map((a): [string, number] => [a.name, a.chats]),
  ];
  const rows = all.filter(([, n]) => n > 0);
  if (!rows.length) return null;
  const agentsFrom = 3 - [r.chats.code, r.chats.chat, r.chats.terminal].filter((n) => !n).length;
  return (
    <Card id="chats" title="Chats" note="with a turn in this time" table={null} setTable={() => {}} i={4}>
      <dl class="us-chats">
        {rows.map(([name, n], i) => (
          <div key={name} class={`us-chat${i === agentsFrom && i > 0 ? " is-agents" : ""}`}>
            <dt>{name}</dt><dd>{n}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
