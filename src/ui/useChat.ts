import { computed } from "@preact/signals";
import { useMemo } from "preact/hooks";
import { chatState } from "../state/app";
import type { ChatState } from "../state/chat";

/**
 * One field of a chat's state. The component re-renders only when that field changes, not on
 * every streamed chunk. `pick` must depend on nothing but the state it gets.
 */
export function useChatField<T>(id: string, pick: (s: ChatState) => T): T {
  const field = useMemo(() => computed(() => pick(chatState(id).value)), [id]);
  return field.value;
}
