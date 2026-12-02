import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JobView } from "../acp/types";
import { chatJobs, dismissJob, dismissedJobs, jobOutput, loadJobs, OUTPUT_POLL_MS, stopJob, visibleJobs } from "../state/jobs";
import { Icon } from "./Icon";
import { jobAddress, openPreview } from "../state/preview";
import { Collapse } from "./motion";

/** "3s", "2m 14s", "1h 05m": how long a command has run. */
export function runtime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

const failed = (j: JobView) => j.state === "exited" && j.exitCode !== 0;

/** The chip's short word: the runtime while it runs, else how it ended. */
export function jobLabel(j: JobView, now: number): string {
  if (j.state === "running") return runtime(now - j.startedAt);
  if (j.state === "stopped") return "stopped";
  return j.exitCode === 0 ? "done" : `exit ${j.exitCode ?? "?"}`;
}

/** The line under an open command's output. */
export function jobSentence(j: JobView, now: number): string {
  const took = runtime((j.endedAt ?? now) - j.startedAt);
  if (j.state === "running") return `Running for ${took}`;
  if (j.state === "stopped") return `Stopped after ${took}`;
  return j.exitCode === 0 ? `Finished after ${took}` : `Exited with code ${j.exitCode ?? "unknown"} after ${took}`;
}

/** A clock for runtimes: ticks each second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), OUTPUT_POLL_MS);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/**
 * The commands a project chat left running in the background (a dev server, a watcher), above its
 * composer: a quiet chip each with a live knot and its runtime. A chip opens to the newest output,
 * with Stop; a finished one says how it ended until it is put away.
 */
export function JobsBar({ id }: { id: string }): JSX.Element | null {
  useEffect(() => { void loadJobs(id); }, [id]);
  const all = chatJobs.value.get(id) ?? [];
  const shown = new Set(visibleJobs(id, chatJobs.value, dismissedJobs.value).map((j) => j.id));
  const now = useNow(all.some((j) => j.state === "running"));
  if (!all.length) return null;
  return (
    <div class="jobs-wrap">
      <div class="jobs" role="region" aria-label="Background commands">
        {all.map((j) => (
          <Collapse key={j.id} open={shown.has(j.id)} fade>
            <JobRow chatId={id} job={j} now={now} />
          </Collapse>
        ))}
      </div>
    </div>
  );
}

function JobRow({ chatId, job, now }: { chatId: string; job: JobView; now: number }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [output, setOutput] = useState<string | null>(null);
  const pre = useRef<HTMLPreElement>(null);
  // Whether the output was scrolled to its end: then it stays there as more comes in.
  const atEnd = useRef(true);
  const running = job.state === "running";
  const bodyId = `job-${chatId}-${job.id}`;

  // Open: read the output now, and again each second while it runs.
  useEffect(() => {
    if (!open) return;
    let live = true;
    const read = async () => {
      const r = await jobOutput(chatId, job.id);
      if (live && r) setOutput(r.output);
    };
    void read();
    if (!running) return () => { live = false; };
    const t = setInterval(() => void read(), OUTPUT_POLL_MS);
    return () => { live = false; clearInterval(t); };
  }, [open, running, chatId, job.id]);

  useLayoutEffect(() => {
    const el = pre.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [output, open]);
  const onScroll = () => {
    const el = pre.current;
    if (el) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  const state = running ? "is-running" : failed(job) ? "is-failed" : "is-ended";
  // A dev server's address: the preview opens it beside the chat (state/preview.ts).
  const address = jobAddress(job, output);
  return (
    <div class={`job ${state}${open ? " is-open" : ""}`}>
      <div class="job-line">
        <button type="button" class="job-chip" aria-expanded={open} aria-controls={bodyId} title={job.command} onClick={() => setOpen(!open)}>
          <span class="job-knot" aria-hidden="true" />
          <span class="job-command">{job.command}</span>
          <span class="job-time micro">{jobLabel(job, now)}</span>
          <Icon name="chevron-down" size={14} />
        </button>
        {address ? (
          <button
            type="button" class="quiet-button job-preview" title={`Open ${address} in the preview`}
            onClick={() => void openPreview({ kind: "address", url: address, job: { chatId, jobId: job.id } })}
          >
            <Icon name="preview" size={14} /><span>Open preview</span>
          </button>
        ) : null}
        {running ? (
          <button type="button" class="icon-button job-quick" aria-label={`Stop ${job.command}`} title="Stop" onClick={() => void stopJob(chatId, job.id)}>
            <Icon name="stop" size={14} />
          </button>
        ) : (
          <button type="button" class="icon-button job-quick" aria-label={`Dismiss ${job.command}`} title="Dismiss" onClick={() => dismissJob(chatId, job.id)}>
            <Icon name="x" size={14} />
          </button>
        )}
      </div>
      <Collapse open={open} id={bodyId}>
        <div class="job-body">
          <pre class="tool-output job-output" ref={pre} onScroll={onScroll} tabIndex={0} aria-label={`Output of ${job.command}`}>
            {output === null ? "Reading the output…" : output.trim() ? output : "No output yet."}
          </pre>
          <div class="job-actions">
            <span class="micro job-state">{jobSentence(job, now)}</span>
            {running ? (
              <button type="button" class="quiet-button job-stop" onClick={() => void stopJob(chatId, job.id)}>
                <Icon name="stop" /><span>Stop</span>
              </button>
            ) : null}
          </div>
        </div>
      </Collapse>
    </div>
  );
}
