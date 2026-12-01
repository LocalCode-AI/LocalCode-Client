import type { PermissionOutcome } from "../acp/types";

/** One open permission question per session; the promise the agent waits on resolves through here. */
export class PermissionResolvers {
  private map = new Map<string, (o: PermissionOutcome) => void>();

  /** A second request for the same session cancels the first, whose promise would otherwise never settle. */
  set(sessionId: string, resolve: (o: PermissionOutcome) => void): void {
    this.map.get(sessionId)?.({ outcome: "cancelled" });
    this.map.set(sessionId, resolve);
  }

  /** Resolves and forgets; false when nothing was open. */
  resolve(sessionId: string, outcome: PermissionOutcome): boolean {
    const r = this.map.get(sessionId);
    if (!r) return false;
    this.map.delete(sessionId);
    r(outcome);
    return true;
  }

  /** Cancels every open question and returns the sessions that had one. */
  cancelAll(): string[] {
    const ids = [...this.map.keys()];
    for (const id of ids) this.resolve(id, { outcome: "cancelled" });
    return ids;
  }
}
