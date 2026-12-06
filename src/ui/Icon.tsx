import type { JSX } from "preact";

// Drawn by hand on a 16 px grid: stroke 1.5, square caps, currentColor.
const PATHS = {
  plus: <path d="M8 3v10M3 8h10" />,
  search: <><circle cx="7" cy="7" r="4.25" /><path d="M10.25 10.25 13 13" /></>,
  gear: (
    <>
      <path d="M12.68 6.24L14.31 6.45L14.31 9.55L12.68 9.76L12.55 10.06L13.56 11.37L11.37 13.56L10.06 12.55L9.76 12.68L9.55 14.31L6.45 14.31L6.24 12.68L5.94 12.55L4.63 13.56L2.44 11.37L3.45 10.06L3.32 9.76L1.69 9.55L1.69 6.45L3.32 6.24L3.45 5.94L2.44 4.63L4.63 2.44L5.94 3.45L6.24 3.32L6.45 1.69L9.55 1.69L9.76 3.32L10.06 3.45L11.37 2.44L13.56 4.63L12.55 5.94Z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  "arrow-up": <path d="M8 13V3.75M4.25 7.5 8 3.75l3.75 3.75" />,
  stop: <rect x="4.5" y="4.5" width="7" height="7" fill="currentColor" stroke="none" />,
  "chevron-down": <path d="M4.75 6.5 8 9.75l3.25-3.25" />,
  "chevron-right": <path d="M6.5 4.75 9.75 8 6.5 11.25" />,
  paperclip: <path d="M10.75 5.25 6 10a1.25 1.25 0 0 0 1.77 1.77l5-5a2.75 2.75 0 0 0-3.89-3.89l-5.13 5.13a4.25 4.25 0 0 0 6.01 6.01L13.5 10.25" />,
  folder: <path d="M2.25 4.25h4l1.5 1.5h6v7h-11.5z" />,
  check: <path d="M3.5 8.5 6.5 11.5 12.5 4.75" />,
  x: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  copy: <><rect x="5.75" y="5.75" width="7.5" height="7.5" /><path d="M10.25 2.75h-7.5v7.5" /></>,
  retry: <path d="M3.25 8a4.75 4.75 0 1 0 1.4-3.36M3.25 2.5v2.75H6" />,
  // Back up the thread to a knot: rewind the chat to a message.
  rewind: <><path d="M13.25 12.75V9.5a3.25 3.25 0 0 0-3.25-3.25H4.5M7 3.75 4.5 6.25 7 8.75" /><rect x="2" y="11" width="3" height="3" fill="currentColor" stroke="none" /></>,
  // A spark with a knot of the thread beside it: a skill the agent can pick up.
  skill: <><path d="M7 2.25 8.75 6.25 12.75 8 8.75 9.75 7 13.75 5.25 9.75 1.25 8 5.25 6.25Z" /><rect x="11.25" y="1.75" width="3" height="3" fill="currentColor" stroke="none" /></>,
  sidebar: <><rect x="2.25" y="3.25" width="11.5" height="9.5" /><path d="M6.25 3.25v9.5" /></>,
  // Settings sections.
  server: <><rect x="2.75" y="2.75" width="10.5" height="4.5" /><rect x="2.75" y="8.75" width="10.5" height="4.5" /><path d="M5.25 5h1M5.25 11h1" /></>,
  // A step of the thread: the line, its knot and the words beside it.
  thread: <><path d="M4.75 2v12M8.75 6h4.5M8.75 9.5h3" /><rect x="2.75" y="5.5" width="4" height="4" fill="currentColor" stroke="none" /></>,
  window: <><rect x="2.25" y="3.25" width="11.5" height="9.5" /><path d="M2.25 6.25h11.5" /></>,
  plug: <path d="M6 2.25v3M10 2.25v3M4.25 5.25h7.5V8a3.75 3.75 0 0 1-7.5 0zM8 11.75v2.25" />,
  monitor: <><rect x="2.25" y="2.75" width="11.5" height="8" /><path d="M8 10.75v2.5M5.25 13.25h5.5" /></>,
  // Three knots in a row: more for a chat.
  more: <><rect x="2.25" y="7" width="2" height="2" fill="currentColor" stroke="none" /><rect x="7" y="7" width="2" height="2" fill="currentColor" stroke="none" /><rect x="11.75" y="7" width="2" height="2" fill="currentColor" stroke="none" /></>,
  // A pushpin: a chat kept at the top.
  pin: <path d="M5.25 2.75h5.5M6.5 2.75v4l-2 2.5h7l-2-2.5v-4M8 9.25v4.5" />,
  // A tile taking the whole grid, and giving the room back.
  expand: <path d="M9.5 2.75h3.75V6.5M6.5 13.25H2.75V9.5M13.25 2.75 9.25 6.75M2.75 13.25l4-4" />,
  shrink: <path d="M13.25 6.75h-4v-4M2.75 9.25h4v4M9.25 6.75l4-4M6.75 9.25l-4 4" />,
  // The overview: four tiles, one of them the knot that is working.
  grid: <><rect x="2.75" y="2.75" width="4.25" height="4.25" /><rect x="9" y="2.75" width="4.25" height="4.25" /><rect x="2.75" y="9" width="4.25" height="4.25" /><rect x="9" y="9" width="4.25" height="4.25" fill="currentColor" stroke="none" /></>,
  // The thread splits: a branch leaves it and ends in a knot of its own (fork a chat).
  fork: <><path d="M4.75 2v12M4.75 11.25l5.5-5.5" /><rect x="9.75" y="2.25" width="4" height="4" fill="currentColor" stroke="none" /></>,
  // A hollow knot beside the thread, not on it: a side question that stays out of the chat.
  aside: <><path d="M4.75 2v12M4.75 7.25h3.5" /><rect x="8.25" y="4.5" width="5.5" height="5.5" /></>,
  // A clock face whose hand ends in a knot: a task that runs on its own at its time (automations).
  clock: <><circle cx="8" cy="8" r="5.75" /><path d="M8 4.75V8h2" /><rect x="9.75" y="7" width="2.5" height="2.5" fill="currentColor" stroke="none" /></>,
  // A microphone: dictation into the composer.
  mic: <><rect x="5.75" y="1.75" width="4.5" height="7.5" rx="2.25" /><path d="M3.25 7.25a4.75 4.75 0 0 0 9.5 0M8 12v2.25" /></>,
  // Three columns on a baseline, the tallest topped by a knot: what was counted (usage).
  usage: <><path d="M2.25 13.75h11.5M4.75 13.75v-3.5M8 13.75V7.75M11.25 13.75v-5.5" /><rect x="6.75" y="3" width="2.5" height="2.5" fill="currentColor" stroke="none" /></>,
  // A page in its frame, a knot on it: the preview of a local web app or a file.
  preview: <><rect x="2.25" y="3.25" width="11.5" height="9.5" /><path d="M2.25 6.25h11.5" /><rect x="4.25" y="8.25" width="3" height="3" fill="currentColor" stroke="none" /></>,
  // Back and on through the preview's pages.
  // A box with its ribbon and a bow: the advent calendar.
  gift: <><path d="M2.75 6.25h10.5v7H2.75zM2 4h12v2.25H2zM8 4v9.25" /><path d="M8 4C6.5 1.75 4.5 2.25 5.25 3.5 5.75 4 8 4 8 4Zm0 0c1.5-2.25 3.5-1.75 2.75-.5C10.25 4 8 4 8 4Z" /></>,
  download: <path d="M8 2.75v7.5M4.75 7 8 10.25 11.25 7M3 13.25h10" />,
  down: <path d="M8 3.25v9M4.5 8.75 8 12.25l3.5-3.5" />,
  back: <path d="M12.75 8H3.75M7.25 4.5 3.75 8l3.5 3.5" />,
  forward: <path d="M3.25 8h9M8.75 4.5 12.25 8l-3.5 3.5" />,
  // Out of the app: the page in the system's browser.
  external: <><path d="M6.75 3.25h-4v10h10v-4" /><path d="M9.5 2.75h3.75V6.5M13.25 2.75 7.75 8.25" /></>,
  // A prompt whose cursor is a knot of the thread: the terminal panel.
  terminal: <><path d="M2.75 4 6.75 8l-4 4" /><rect x="9" y="9.5" width="3.5" height="3.5" fill="currentColor" stroke="none" /></>,
} satisfies Record<string, JSX.Element>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }): JSX.Element {
  return (
    <svg
      class="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true" focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

/** The "l" of the start-screen wordmark (╷ │ │ └), with the longer foot of the app icon. */
export function LogoMark({ size = 16 }: { size?: number }): JSX.Element {
  return (
    <svg class="logo-mark" width={size} height={size} viewBox="0 0 22 22" fill="currentColor" aria-hidden="true" focusable="false">
      <rect x="5" y="2" width="2" height="18" />
      <rect x="5" y="18" width="11" height="2" />
      {/* Winter only (CSS): a little snow on the stem and the foot. */}
      <rect class="logo-snow" x="4" y="0.6" width="4" height="2" rx="1" />
      <rect class="logo-snow" x="9" y="16.8" width="6" height="1.6" rx=".8" />
    </svg>
  );
}
