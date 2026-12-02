import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { activeId } from "../state/app";

/** The chat a part of the view belongs to: with chats side by side, its column's chat. */
export const ShownChat = createContext<string | null>(null);

/** The chat this part of the view shows: its column's, or the open chat outside of one. */
export function useShownChat(): string | null {
  return useContext(ShownChat) ?? activeId.value;
}
