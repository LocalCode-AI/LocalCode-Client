import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "../ui/Icon";
import { Markdown } from "../ui/Markdown";
import { motionOff } from "../ui/motion";
import { Picker, type PickItem } from "../ui/Picker";
import type { QuickPort } from "./port";
import {
  QUICK_EVENTS as EV, QUICK_IMAGE_MAX, QUICK_IMAGES_MAX, QUICK_TEXT_MAX, type QuickImage, type QuickInit, type QuickPlace, type QuickSnapshot,
} from "./protocol";

// The quick entry window: one line for a question, where it goes (a quick chat or a recent
// project), the answer streaming below, "Open in LocalCode" to carry on there. The main window
// runs the chat (src/state/quick.ts); this page only shows it.

const PLACE_KEY = "localcode.quick.place";
/** A finished conversation is still there when the window comes back within this time; later it starts empty. */
const KEEP_MS = 2 * 60 * 1000;

interface Picture extends QuickImage { id: number; url: string }

const readPlace = () => { try { return localStorage.getItem(PLACE_KEY); } catch { return null; } };
const writePlace = (key: string) => { try { localStorage.setItem(PLACE_KEY, key); } catch { /* the next start takes a quick chat */ } };

const isBusy = (s: QuickSnapshot | null) => !!s && (s.status === "starting" || s.status === "running" || s.status === "waiting");

/** A picture from the clipboard as base64, or a sentence why it does not go along. */
function readPicture(file: File): Promise<QuickImage | string> {
  if (file.size > QUICK_IMAGE_MAX) return Promise.resolve(`The picture is over ${QUICK_IMAGE_MAX / 1024 / 1024} MB, so it was not attached.`);
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return Promise.resolve("Only PNG, JPEG, GIF and WebP pictures can go along.");
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve({ data: String(r.result).replace(/^data:[^,]*,/, ""), mimeType: file.type });
    r.onerror = () => resolve("The picture could not be read.");
    r.readAsDataURL(file);
  });
}

export function QuickEntry({ port }: { port: QuickPort }): JSX.Element {
  const [places, setPlaces] = useState<QuickPlace[]>([{ key: "chat", label: "Quick chat", hint: "No folder, no tools", target: { kind: "chat" } }]);
  const [placeKey, setPlaceKey] = useState<string>(() => readPlace() ?? "chat");
  const [snap, setSnap] = useState<QuickSnapshot | null>(null);
  const [down, setDown] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [active, setActive] = useState(0);
  const [leaving, setLeaving] = useState(false);
  // Bumped each time the window is shown: the panel comes in again.
  const [entrance, setEntrance] = useState(0);
  const closeOnBlur = useRef(true);
  const hiddenAt = useRef(0);
  const handing = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const placeButton = useRef<HTMLButtonElement>(null);
  const nextPicture = useRef(0);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;

  const place = places.find((p) => p.key === placeKey) ?? places[0];
  const inChat = !!snap?.chatId && snap.status !== "error";
  const busy = isBusy(snap);

  const hide = () => {
    setLeaving(false);
    setPicking(false);
    hiddenAt.current = Date.now();
    void port.invoke("quick_hide");
  };
  const close = () => {
    if (leavingRef.current) return;
    if (motionOff()) { hide(); return; }
    setLeaving(true);
  };
  const reset = () => {
    port.toMain(EV.reset);
    setSnap(null);
    setNote(null);
    field.current?.focus();
  };

  useEffect(() => {
    const offs = [
      port.on(EV.init, (p) => {
        const init = p as QuickInit | null;
        if (!init || !Array.isArray(init.places)) return;
        setPlaces(init.places.length ? init.places : places);
        setSnap(init.snapshot ?? null);
        setDown(init.down ?? null);
      }),
      port.on(EV.state, (p) => setSnap((p as QuickSnapshot | null) ?? null)),
      port.on(EV.shown, () => {
        const s = snapRef.current;
        // A conversation that ended a while ago makes way for a new question.
        if (s && !isBusy(s) && Date.now() - hiddenAt.current > KEEP_MS) { port.toMain(EV.reset); setSnap(null); }
        setLeaving(false);
        handing.current = false;
        setEntrance((n) => n + 1);
        port.toMain(EV.hello);
        void port.invoke<{ closeOnBlur?: boolean }>("quick_get").then((q) => { closeOnBlur.current = q?.closeOnBlur !== false; }, () => {});
      }),
      port.on(EV.dismiss, () => close()),
    ];
    port.toMain(EV.hello);
    void port.invoke<{ closeOnBlur?: boolean }>("quick_get").then((q) => { closeOnBlur.current = q?.closeOnBlur !== false; }, () => {});
    // Another window took the focus: the quick entry goes, unless that is turned off.
    const blur = () => { if (closeOnBlur.current && !handing.current) close(); };
    window.addEventListener("blur", blur);
    return () => { for (const off of offs) off(); window.removeEventListener("blur", blur); };
  }, []);

  // The field takes the focus whenever the window comes.
  useEffect(() => { field.current?.focus(); }, [entrance]);

  // The window is as tall as what it shows (src-tauri/src/quick.rs keeps it within limits).
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let last = 0;
    const fit = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h && h !== last) { last = h; void port.invoke("quick_fit", { height: h }); }
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => ro.disconnect();
  }, []);

  // The field grows with its text, up to a few lines.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text]);

  const ask = () => {
    const q = text.trim();
    if (!q || busy || q.length > QUICK_TEXT_MAX) return;
    const followUp = inChat;
    port.toMain(EV.ask, { text: q, target: place.target, images: pictures.map(({ data, mimeType }) => ({ data, mimeType })), followUp });
    // Shown at once; the main window's snapshot follows.
    setSnap(followUp && snap
      ? { ...snap, turns: [...snap.turns, { question: q, answer: "" }], status: "running", step: null, error: null }
      : { chatId: null, title: "", place: place.label, turns: [{ question: q, answer: "" }], step: null, status: "starting", error: null });
    setText("");
    setPictures([]);
    setNote(null);
  };

  const handOver = () => {
    handing.current = true;
    hiddenAt.current = Date.now();
    void port.invoke("quick_hand_over", { chatId: snap?.chatId ?? null }).catch(() => { handing.current = false; });
  };

  const pickPlace = (p: QuickPlace) => {
    setPlaceKey(p.key);
    writePlace(p.key);
    setPicking(false);
    field.current?.focus();
  };

  const items: PickItem[] = places.map((p) => ({ id: p.key, label: p.label, hint: p.hint, checked: p.key === place.key, mono: p.target.kind === "project" }));

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const mod = e.ctrlKey || e.metaKey;
    if (picking) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + places.length) % places.length);
        return;
      }
      if (e.key === "Enter") { e.preventDefault(); pickPlace(places[active]); return; }
      if (e.key === "Escape") { e.preventDefault(); setPicking(false); return; }
    }
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key === "Enter" && !e.shiftKey && !mod) { e.preventDefault(); ask(); return; }
    if (mod && e.key.toLowerCase() === "o" && snap?.chatId) { e.preventDefault(); handOver(); return; }
    if (mod && e.key.toLowerCase() === "n" && snap && !busy) { e.preventDefault(); reset(); return; }
    if (mod && e.key.toLowerCase() === "p" && !inChat && !busy) {
      e.preventDefault();
      setActive(Math.max(0, places.findIndex((p) => p.key === place.key)));
      setPicking(!picking);
    }
  };

  const onPaste = (e: ClipboardEvent) => {
    const data = e.clipboardData;
    if (!data || data.types.includes("text/plain")) return;
    const files = [...data.items].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).filter((f): f is File => !!f);
    if (!files.length) return;
    e.preventDefault();
    for (const f of files) {
      void readPicture(f).then((r) => {
        if (typeof r === "string") { setNote(r); return; }
        setPictures((now) => {
          if (now.length >= QUICK_IMAGES_MAX) { setNote(`Up to ${QUICK_IMAGES_MAX} pictures go with one question.`); return now; }
          return [...now, { ...r, id: nextPicture.current++, url: `data:${r.mimeType};base64,${r.data}` }];
        });
      });
    }
  };

  const knot = snap?.status === "waiting" ? "is-waiting" : busy ? "is-running" : snap?.status === "error" ? "is-failed" : snap?.status === "done" ? "is-done" : "";
  const placeholder = inChat ? "Ask a follow-up" : place.target.kind === "project" ? `Ask about ${place.label}` : "Ask LocalCode";
  const last = snap?.turns.length ? snap.turns.length - 1 : -1;

  return (
    <div ref={root} class={`quick${leaving ? " is-leaving" : ""}`}>
      <div
        key={entrance} class="quick-panel" role="dialog" aria-label="Quick entry"
        onAnimationEnd={(e) => { if (leaving && e.target === e.currentTarget) hide(); }}
      >
        <div class="quick-ask">
          <span class={`quick-knot ${knot}`} aria-hidden="true" />
          <textarea
            ref={field} class="quick-field" rows={1} value={text} placeholder={placeholder} aria-label={placeholder}
            spellcheck={false} autoComplete="off" maxLength={QUICK_TEXT_MAX}
            onInput={(e) => setText(e.currentTarget.value)} onKeyDown={onKeyDown} onPaste={onPaste}
          />
          {inChat || busy ? (
            <span class="quick-place-fixed micro" title={snap?.place}>{snap?.place}</span>
          ) : (
            <button
              ref={placeButton} type="button" class="quiet-button quick-place" aria-haspopup="listbox" aria-expanded={picking}
              title="Where to ask (Ctrl+P)" onMouseDown={(e) => e.preventDefault()}
              onClick={() => { setActive(Math.max(0, places.findIndex((p) => p.key === place.key))); setPicking(!picking); }}
            >
              <Icon name={place.target.kind === "project" ? "folder" : "thread"} size={14} />
              <span class="quick-place-label">{place.label}</span>
              <Icon name="chevron-down" size={14} />
            </button>
          )}
        </div>
        {pictures.length ? (
          <ul class="quick-pictures" aria-label="Pictures">
            {pictures.map((p) => (
              <li key={p.id} class="quick-picture">
                <img src={p.url} alt="Pasted picture" />
                <button type="button" class="icon-button" aria-label="Remove picture" onClick={() => setPictures((now) => now.filter((x) => x.id !== p.id))}>
                  <Icon name="x" size={12} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {picking ? (
          <Picker
            items={items} active={active} onActive={setActive} onPick={(it) => pickPlace(places.find((p) => p.key === it.id) ?? places[0])}
            onClose={() => setPicking(false)} anchor={placeButton} place="inline" label="Where to ask" class="quick-places"
          />
        ) : null}
        {note ? <p class="quick-note" role="status">{note}</p> : null}
        {snap?.turns.length ? (
          <div class="quick-turns" aria-live="polite">
            {snap.turns.map((t, i) => {
              const live = i === last && busy;
              return (
                <section key={i} class={`quick-turn${live ? " is-live" : ""}`}>
                  <p class="quick-q">{t.question}</p>
                  {t.answer ? <div class="quick-a"><Markdown text={t.answer} streaming={live} /></div> : null}
                  {i === last ? <Status snap={snap} answered={!!t.answer} onOpen={handOver} /> : null}
                </section>
              );
            })}
          </div>
        ) : down ? <p class="quick-note" role="status">{down}</p> : null}
        <footer class="quick-foot">
          {busy && snap?.chatId ? (
            <button type="button" class="quiet-button" onClick={() => port.toMain(EV.stop)}>
              <Icon name="stop" size={12} /><span>Stop</span>
            </button>
          ) : snap && !busy ? (
            <button type="button" class="quiet-button" onClick={reset}><span>New</span><kbd>Ctrl+N</kbd></button>
          ) : (
            <span class="quick-hint micro">Enter to ask, Shift+Enter for a new line</span>
          )}
          <span class="quick-gap" />
          {snap?.chatId ? (
            <button type="button" class="text-button quick-open" onClick={handOver}>
              <span>Open in LocalCode</span><kbd>Ctrl+O</kbd>
            </button>
          ) : (
            <span class="quick-hint micro">Esc to close</span>
          )}
        </footer>
      </div>
    </div>
  );
}

function Status({ snap, answered, onOpen }: { snap: QuickSnapshot; answered: boolean; onOpen: () => void }): JSX.Element | null {
  if (snap.status === "waiting") {
    return (
      <p class="quick-status is-waiting" role="status">
        <span>Waits for your answer in LocalCode</span>
        <button type="button" class="text-button" onClick={onOpen}>Answer</button>
      </p>
    );
  }
  if (snap.status === "error" && snap.error) return <p class="quick-status is-failed" role="alert">{snap.error}</p>;
  if (snap.status === "starting") return <p class="quick-status is-running" role="status">Starting a chat</p>;
  if (snap.status === "running" && (snap.step || !answered)) return <p class="quick-status is-running" role="status">{snap.step ?? "Thinking"}</p>;
  return null;
}
