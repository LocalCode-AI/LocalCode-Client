import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { copyLastAnswer, keyLabel } from "../keys";
import {
  activeId, agentKinds, chatCommands, chats, chatState, deleteChat, globalError, openChat, page, restartAgent, send, setSetting, settings,
} from "../state/app";
import { agentRows, openAgent } from "../state/agents";
import { chatKind } from "../state/group";
import { isPinned, togglePin } from "../state/pins";
import { openSkills } from "../state/skills";
import { requestTour } from "../state/tour";
import { area, focusSetting, headerPicker, paletteOpen, renameRequest, sidebarOpen } from "../state/ui";
import { exportChat, startAgentChat, startProjectChat, startQuickChat } from "./actions";
import { agentName } from "./Empty";
import { baseName } from "./files";
import { Icon } from "./Icon";
import { Picker, pickerKey, type PickItem } from "./Picker";
import { sentenceCase, shownSettings } from "./Settings";

interface Section { name: string; items: PickItem[] }

const isWordStart = (t: string, i: number) => i === 0 || /[\s\-_/.:]/.test(t[i - 1]);

/**
 * Higher is better, null is no match. A substring wins over letters spread out,
 * and a match at a word start wins over one inside a word.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();
  const at = t.indexOf(q);
  if (at >= 0) return 1000 + (isWordStart(t, at) ? 200 : 0) - at - t.length / 100;
  const letters = q.replace(/\s+/g, "");
  let score = 0, from = 0, run = 0;
  for (const ch of letters) {
    const i = t.indexOf(ch, from);
    if (i < 0) return null;
    run = i === from ? run + 1 : 0;
    score += 1 + run * 2 + (isWordStart(t, i) ? 3 : 0) - Math.min(i - from, 5) * 0.2;
    from = i + 1;
  }
  return score;
}

/** Without a query: everything in order. With one: matches only, best first, sections ordered by their best match. */
export function rankSections(query: string, sections: Section[]): PickItem[] {
  if (!query.trim()) return sections.flatMap((s) => s.items.map((it) => ({ ...it, section: s.name })));
  const ranked = sections
    .map((s) => {
      const hits = s.items
        .map((it) => ({ it, score: fuzzyScore(query, `${it.label} ${it.hint ?? ""}`) }))
        .filter((x): x is { it: PickItem; score: number } => x.score !== null)
        .sort((a, b) => b.score - a.score);
      return { name: s.name, hits, best: hits[0]?.score ?? -Infinity };
    })
    .filter((s) => s.hits.length)
    .sort((a, b) => b.best - a.best);
  return ranked.flatMap((s) => s.hits.map((h) => ({ ...h.it, section: s.name })));
}

interface Command { id: string; label: string; hint?: string; mono?: boolean; run: () => void }

function commands(confirmDelete: () => void): Command[] {
  const id = activeId.value;
  const st = id ? chatState(id).value : null;
  const open = id ? chats.value.find((c) => c.id === id) : undefined;
  const inChat = Boolean(open);
  const toChat = () => { page.value = "chat"; };
  // Ctrl+N starts the area's own kind of chat.
  const quickKey = area.value === "chat" ? keyLabel("N") : undefined;
  const list: Command[] = [
    { id: "new", label: "New chat", hint: quickKey, run: () => void startQuickChat() },
    { id: "new-project", label: "New project chat", hint: area.value === "code" ? keyLabel("N") : undefined, run: () => void startProjectChat() },
    // A chat with each installed agent.
    ...agentKinds.value.filter((k) => k.available).map((k) => ({
      id: `new-agent:${k.kind}`, label: `New chat with ${k.title}`, run: () => void startAgentChat(k.kind),
    })),
    { id: "settings", label: "Open settings", hint: keyLabel(","), run: () => { page.value = "settings"; } },
    { id: "skills", label: "Skills", run: () => openSkills() },
    { id: "new-skill", label: "New skill", run: () => openSkills(true) },
    {
      id: "sidebar", label: sidebarOpen.value ? "Hide sidebar" : "Show sidebar", hint: keyLabel("B"),
      run: () => { sidebarOpen.value = !sidebarOpen.value; },
    },
  ];
  if (inChat && id) {
    list.push(
      // Another agent's chat has that agent's model and modes; a quick chat has no modes.
      ...(open?.agent ? [] : [{ id: "model", label: "Switch model", run: () => { toChat(); headerPicker.value = "model"; } }]),
      ...(open && chatKind(open) === "code" && !open.agent ? [{ id: "mode", label: "Switch mode", run: () => { toChat(); headerPicker.value = "mode"; } }] : []),
      { id: "pin", label: isPinned(id) ? "Unpin chat" : "Pin chat", run: () => togglePin(id) },
      { id: "rename", label: "Rename chat", run: () => { toChat(); renameRequest.value = id; } },
      { id: "delete", label: "Delete chat", run: confirmDelete },
      { id: "copy", label: "Copy last answer", hint: keyLabel("C", true), run: () => void copyLastAnswer() },
      { id: "export", label: "Export chat as Markdown", run: () => void exportChat() },
    );
    // The agent's own commands run as a message, like typing them in the composer.
    if (!st?.running) {
      for (const c of chatCommands.value.get(id) ?? []) {
        list.push({ id: `agent:${c.name}`, label: `/${c.name}`, hint: c.description, mono: true, run: () => { toChat(); void send(`/${c.name}`); } });
      }
    }
  }
  list.push({ id: "restart", label: "Restart the agent", run: () => void restartAgent() });
  // The first start's tour, again (Tour.tsx); it comes once the palette has gone.
  list.push({ id: "tour", label: "Show the tour", run: requestTour });
  return list;
}

/** Ctrl+K: chats, commands and settings in one list. `leaving` while it plays its closing animation. */
export function Palette({ leaving = false, onAnimationEnd }: { leaving?: boolean; onAnimationEnd?: (e: AnimationEvent) => void }): JSX.Element {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  // The results come in one after another as the palette opens; what typing brings is just there.
  const [typed, setTyped] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Focus goes back where it was, so closing does not strand the caret.
  const before = useRef<Element | null>(document.activeElement);

  const giveBack = () => {
    const el = before.current as HTMLElement | null;
    before.current = null;
    // What the pick opened (an agent's panel) may have taken the focus already; it keeps it.
    const now = document.activeElement;
    if (now && now !== document.body && !box.current?.contains(now)) return;
    if (el?.isConnected) el.focus();
  };
  useEffect(() => {
    input.current?.focus();
    return giveBack;
  }, []);
  // Focus goes back as soon as it starts closing, not when the closing animation ends.
  useEffect(() => { if (leaving) giveBack(); }, [leaving]);
  useEffect(() => { if (deleting) list.current?.focus(); }, [deleting]);

  const close = () => { paletteOpen.value = false; };

  const cmds = commands(() => {
    const c = chats.value.find((x) => x.id === activeId.value);
    if (c) { setDeleting({ id: c.id, title: c.title }); setActive(0); }
  });
  const chatItems: PickItem[] = [...chats.value]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    // A quick chat says so; a project chat names its folder, and another agent's chat that agent too.
    .map((c) => ({
      id: `chat:${c.id}`, label: c.title, checked: c.id === activeId.value,
      hint: chatKind(c) === "chat" ? "Chat" : c.agent ? `${agentName(c.agent)} in ${baseName(c.cwd)}` : baseName(c.cwd),
    }));
  // The other agents on the hub (none while it is off): picking one opens its panel by its row.
  const agentItems: PickItem[] = agentRows.value.map((r) => ({
    id: `agent:${r.agent.id}`, label: r.agent.name, hint: r.kind ?? (r.agent.cwd ? baseName(r.agent.cwd) : "LocalCode"),
  }));
  const settingItems: PickItem[] = shownSettings(settings.value?.settings ?? []).map((s) => ({
    id: `setting:${s.id}`, label: sentenceCase(s.label), hint: s.kind === "toggle" ? (s.on ? "On" : "Off") : sentenceCase(s.value),
  }));

  const items: PickItem[] = deleting
    ? [{ id: "cancel", label: "Cancel" }, { id: "confirm-delete", label: "Delete chat", tone: "red" }]
    : rankSections(query, [
      { name: "Chats", items: chatItems },
      { name: "Agents", items: agentItems },
      { name: "Commands", items: cmds.map(({ id, label, hint, mono }) => ({ id: `cmd:${id}`, label, hint, mono })) },
      { name: "Settings", items: settingItems },
    ]);
  const current = Math.min(active, Math.max(0, items.length - 1));

  const pick = (it: PickItem) => {
    if (deleting) {
      if (it.id === "confirm-delete") void deleteChat(deleting.id);
      close();
      return;
    }
    const [kind, ...rest] = it.id.split(":");
    const id = rest.join(":");
    if (kind === "cmd") {
      const cmd = cmds.find((c) => c.id === id);
      // Delete asks first, in the palette itself.
      if (id !== "delete") close();
      cmd?.run();
    } else if (kind === "chat") {
      close();
      void openChat(id);
    } else if (kind === "agent") {
      close();
      // The panel hangs off the agent's row, so the sidebar shows.
      sidebarOpen.value = true;
      openAgent(id);
    } else if (kind === "setting") {
      close();
      const s = settings.value?.settings.find((x) => x.id === id);
      // The palette is gone by now, so a refusal goes to the window's error banner.
      if (s?.kind === "toggle") void setSetting(id, !s.on).then((e) => { if (e) globalError.value = e; });
      else { page.value = "settings"; focusSetting.value = id; }
    }
  };

  const onKey = (e: KeyboardEvent) => {
    pickerKey(e, items.length, current, setActive, () => items[current] && pick(items[current]), close);
  };

  return (
    <div
      ref={box} class={`palette${leaving ? " is-leaving" : ""}${typed ? "" : " is-opening"}`} role="dialog" aria-modal="true" aria-label="Command palette"
      inert={leaving || undefined} onAnimationEnd={onAnimationEnd}
    >
      {deleting ? (
        <p class="palette-question">Delete chat "{deleting.title}"? This cannot be undone.</p>
      ) : (
        <label class="palette-search">
          <Icon name="search" />
          <input
            ref={input} type="text" value={query} placeholder="Search chats, commands and settings"
            aria-label="Search chats, commands and settings" autoComplete="off" spellcheck={false}
            onInput={(e) => { setQuery(e.currentTarget.value); setActive(0); setTyped(true); }}
            onKeyDown={onKey}
          />
        </label>
      )}
      <Picker
        items={items} active={current} onActive={setActive} onPick={pick} onClose={close} anchor={box} listRef={list}
        place="inline" label={deleting ? "Delete chat" : "Results"} empty={`Nothing matches "${query.trim()}"`}
        onKeyDown={deleting ? onKey : undefined}
      />
    </div>
  );
}
