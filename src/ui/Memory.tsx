import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { addMemory, loadMemory, memory, memoryError, removeMemory } from "../state/memory";
import { inTauri } from "./files";
import { Icon } from "./Icon";

// Settings > Agent > Memory: your notes for every project (state/memory.ts), listed like the
// permission rules, with a field to add one. Each goes with every task in every project and
// quick chat; a project's own rules win where they say otherwise.

/**
 * Beside the row's label: how many notes there are (the agent's count until the list is read), and
 * the file itself in your editor, for the text that is not a note.
 */
export function MemoryAction({ fallback, setError }: { fallback: string; setError: (e: string | null) => void }): JSX.Element {
  const m = memory.value;
  const n = m?.notes.length;
  const text = n === undefined ? fallback : n === 0 ? "None" : `${n} note${n === 1 ? "" : "s"}`;
  const open = async () => {
    if (!m?.exists) return;
    if (!inTauri()) return setError("Opening files needs the desktop app.");
    try {
      const { openPath } = await import("@tauri-apps/plugin-opener");
      await openPath(m.path);
      setError(null);
    } catch {
      setError(`Could not open ${m.file}. Check that your system has an app for Markdown files.`);
    }
  };
  return (
    <>
      <span class="set-value">{text.charAt(0).toUpperCase() + text.slice(1)}</span>
      {m?.exists ? <button type="button" class="button-quiet" title={m.path} onClick={() => void open()}>Open file</button> : null}
    </>
  );
}

export function MemoryList({ setError }: { setError: (e: string | null) => void }): JSX.Element {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadMemory(); }, []);
  const m = memory.value;

  const add = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    // A refusal shows under the row; the field keeps the text to fix it.
    const refused = await addMemory(text);
    setBusy(false);
    setError(refused);
    if (!refused) setDraft("");
  };
  const remove = async (index: number, note: string) => setError(await removeMemory(index, note));

  if (memoryError.value && !m) return <p class="set-list-none set-memory-none">{memoryError.value}</p>;
  return (
    <div class="set-rules set-memory">
      {m?.notes.length ? (
        <ul class="set-list" aria-label="Your notes for every project">
          {m.notes.map((note, i) => (
            <li key={`${i}:${note}`}>
              <span class="set-memory-text">{note}</span>
              <button type="button" class="icon-button" aria-label={`Remove note: ${note}`} title="Remove" onClick={() => void remove(i, note)}>
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : m ? (
        <p class="set-list-none">No notes yet. Each one goes with every task, in every project.</p>
      ) : null}
      {m?.otherLines ? (
        <p class="set-list-none">
          {`${m.file} has ${m.otherLines} more line${m.otherLines === 1 ? "" : "s"} of your own text, sent along too. Open file edits it.`}
        </p>
      ) : null}
      <div class="set-rule-add">
        <input
          type="text" class="set-input set-memory-input" value={draft} placeholder="Keep answers short" aria-label="New note for every project"
          maxLength={500} onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); void add(); }
            // Escape clears what was typed first; an empty field leaves it to the dialog.
            else if (e.key === "Escape" && draft) { e.preventDefault(); setDraft(""); }
          }}
        />
        <button type="button" class="button-quiet" disabled={!draft.trim() || busy} onClick={() => void add()}>Add</button>
      </div>
    </div>
  );
}
