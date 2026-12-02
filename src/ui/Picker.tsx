import { Fragment, type ComponentChildren, type JSX, type RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./Icon";
import { Marked } from "./Marked";
import { useLeaving } from "./motion";

export interface PickItem {
  id: string;
  label: string;
  hint?: string;
  /** Paths and commands are shown in the code font. */
  mono?: boolean;
  tone?: "rose" | "red";
  checked?: boolean;
  /** A heading drawn above the first item of each run of the same section. */
  section?: string;
  /** A second line: where a search found it, the words lit up (state/search.ts). */
  snippet?: { text: string; marks: Array<[number, number]> };
}

interface PickerProps {
  items: PickItem[];
  active: number;
  onActive: (i: number) => void;
  onPick: (item: PickItem) => void;
  onClose: () => void;
  /** Clicks here do not count as outside (the button that opened the list). */
  anchor?: RefObject<HTMLElement | null>;
  place: "below-left" | "below-right" | "above" | "inline";
  label: string;
  class?: string;
  empty?: string;
  listRef?: RefObject<HTMLDivElement | null>;
  onKeyDown?: (e: KeyboardEvent) => void;
  /** Playing its closing animation; `onAnimationEnd` then takes it away (useLeaving). */
  leaving?: boolean;
  onAnimationEnd?: (e: AnimationEvent) => void;
}

/** Arrow keys, Enter/Tab and Escape for a list; true when the key was used. */
export function pickerKey(e: KeyboardEvent, len: number, active: number, setActive: (i: number) => void, pick: () => void, close: () => void): boolean {
  if (e.defaultPrevented) return false;
  switch (e.key) {
    case "ArrowDown": if (len) setActive((active + 1) % len); break;
    case "ArrowUp": if (len) setActive((active - 1 + len) % len); break;
    case "Enter": case "Tab": if (!len) return false; pick(); break;
    case "Escape": close(); break;
    default: return false;
  }
  e.preventDefault();
  e.stopPropagation();
  return true;
}

export function Picker(p: PickerProps): JSX.Element {
  const own = useRef<HTMLDivElement>(null);
  const ref = p.listRef ?? own;

  useEffect(() => {
    if (p.leaving) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || p.anchor?.current?.contains(t)) return;
      p.onClose();
    };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [p.onClose, p.leaving]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(`[data-i="${p.active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [p.active, p.items]);

  return (
    <div
      ref={ref} class={`picker picker-${p.place}${p.class ? ` ${p.class}` : ""}${p.leaving ? " is-leaving" : ""}`} role="listbox" aria-label={p.label}
      tabIndex={-1} onKeyDown={p.onKeyDown} inert={p.leaving || undefined} onAnimationEnd={p.onAnimationEnd}
    >
      {p.items.length === 0 ? <div class="picker-empty">{p.empty ?? "Nothing found"}</div> : null}
      {p.items.map((it, i) => (
        <Fragment key={`${it.section ?? ""}:${it.id}`}>
          {it.section && it.section !== p.items[i - 1]?.section ? <div class="picker-section" role="presentation">{it.section}</div> : null}
          <div
            data-i={i} role="option" aria-selected={i === p.active} style={{ "--n": i }}
            class={`picker-item${i === p.active ? " is-active" : ""}${it.snippet ? " has-snippet" : ""}`}
            onMouseMove={() => i !== p.active && p.onActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => p.onPick(it)}
          >
            <span class={`picker-label${it.mono ? " mono" : ""}${it.tone ? ` tone-${it.tone}` : ""}`}>{it.label}</span>
            {it.hint ? <span class="picker-hint">{it.hint}</span> : null}
            {it.checked ? <span class="picker-check"><Icon name="check" size={14} /></span> : null}
            {it.snippet ? <Marked class="picker-snippet" text={it.snippet.text} marks={it.snippet.marks} /> : null}
          </div>
        </Fragment>
      ))}
    </div>
  );
}

/** A quiet text button with a chevron that opens a Picker below it. */
export function MenuButton(p: {
  open: boolean;
  setOpen: (v: boolean) => void;
  items: PickItem[];
  onPick: (item: PickItem) => void;
  label: string;
  title: string;
  class?: string;
  place?: "below-left" | "below-right";
  empty?: string;
  children: ComponentChildren;
}): JSX.Element {
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const start = Math.max(0, p.items.findIndex((i) => i.checked));
  const [active, setActive] = useState(start);

  useEffect(() => {
    if (!p.open) return;
    setActive(start);
    list.current?.focus();
  }, [p.open]);

  const close = () => { p.setOpen(false); button.current?.focus(); };
  const pick = (it: PickItem) => { p.onPick(it); close(); };
  const presence = useLeaving(p.open);

  return (
    <div class="menu-anchor">
      <button
        ref={button} type="button" class={`quiet-button ${p.class ?? ""}`} title={p.title} aria-label={p.label}
        aria-haspopup="listbox" aria-expanded={p.open} onClick={() => p.setOpen(!p.open)}
      >
        {p.children}
        <Icon name="chevron-down" size={14} />
      </button>
      {presence.shown ? (
        <Picker
          items={p.items} active={active} onActive={setActive} onPick={pick} onClose={() => p.setOpen(false)}
          anchor={button} listRef={list} place={p.place ?? "below-right"} label={p.label} empty={p.empty}
          onKeyDown={(e) => pickerKey(e, p.items.length, active, setActive, () => pick(p.items[active]), close)}
          leaving={presence.leaving} onAnimationEnd={presence.onAnimationEnd}
        />
      ) : null}
    </div>
  );
}
