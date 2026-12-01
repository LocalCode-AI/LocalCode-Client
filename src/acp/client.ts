import { version } from "../../package.json";
import type { Transport } from "./transport";
import type { InitializeResult, PermissionOutcome, PermissionRequest, RpcError, SessionUpdate } from "./types";

const METHOD_NOT_FOUND = -32601;
const INTERNAL = -32603;
/** What a request in flight is rejected with when the process ends; the app words the rest. */
export const AGENT_STOPPED = "The agent stopped.";

interface Pending { resolve: (v: any) => void; reject: (e: RpcError) => void }

/**
 * JSON-RPC 2.0 client side of ACP, one message per line. Same rules as the
 * agent's RpcPeer: integer ids, responses with unknown ids are dropped, a
 * response is never answered, notifications get no reply.
 */
export class AcpClient {
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private updateListeners: Array<(sessionId: string, update: SessionUpdate) => void> = [];
  private notificationListeners: Array<(method: string, params: unknown) => void> = [];
  private permissionHandler: ((req: PermissionRequest) => Promise<PermissionOutcome>) | null = null;

  constructor(private transport: Transport) {
    transport.onLine((line) => this.handleLine(line));
    // The process is gone, so nothing will answer what is in flight.
    transport.onExit(() => {
      const pending = [...this.pending.values()];
      this.pending.clear();
      for (const p of pending) p.reject({ code: INTERNAL, message: AGENT_STOPPED });
    });
  }

  request<T>(method: string, params?: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) });
    });
  }

  notify(method: string, params?: unknown): void {
    this.send({ jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) });
  }

  onUpdate(cb: (sessionId: string, update: SessionUpdate) => void): void {
    this.updateListeners.push(cb);
  }

  onPermission(handler: (req: PermissionRequest) => Promise<PermissionOutcome>): void {
    this.permissionHandler = handler;
  }

  initialize(): Promise<InitializeResult> {
    return this.request<InitializeResult>("initialize", {
      protocolVersion: 1,
      clientInfo: { name: "localcode-desktop", title: "LocalCode", version },
      clientCapabilities: { session: { notices: {} } },
    });
  }

  // JSON.stringify escapes newlines inside strings, so this is always one line.
  private send(msg: unknown): void {
    this.transport.send(JSON.stringify(msg));
  }

  private handleLine(raw: string): void {
    const line = raw.trim();
    if (!line) return;
    let msg: any;
    try { msg = JSON.parse(line); } catch {
      console.warn("acp: ignoring a line that is not JSON:", line.slice(0, 200));
      return;
    }
    if (Array.isArray(msg) || msg === null || typeof msg !== "object") {
      console.warn("acp: ignoring a line that is not a JSON-RPC message:", line.slice(0, 200));
      return;
    }
    if (typeof msg.method === "string") {
      if (msg.id === undefined || msg.id === null) this.handleNotification(msg.method, msg.params);
      else void this.handleRequest(msg.id, msg.method, msg.params);
      return;
    }
    if ("result" in msg || "error" in msg) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(msg.error as RpcError);
      else p.resolve(msg.result);
      return;
    }
    console.warn("acp: ignoring a line that is not a JSON-RPC message:", line.slice(0, 200));
  }

  /** Every notification other than session/update (`_localcode/agents/changed`). */
  onNotification(cb: (method: string, params: unknown) => void): void {
    this.notificationListeners.push(cb);
  }

  private handleNotification(method: string, params: any): void {
    if (method !== "session/update") {
      for (const cb of this.notificationListeners) {
        try { cb(method, params); } catch (e) { console.warn("acp: notification listener failed:", e); }
      }
      return;
    }
    for (const cb of this.updateListeners) {
      // One broken listener must not starve the others.
      try { cb(params?.sessionId, params?.update); } catch (e) { console.warn("acp: update listener failed:", e); }
    }
  }

  private async handleRequest(id: unknown, method: string, params: any): Promise<void> {
    const handler = method === "session/request_permission" ? this.permissionHandler : null;
    if (!handler) {
      this.send({ jsonrpc: "2.0", id, error: { code: METHOD_NOT_FOUND, message: `Method not found: ${method}` } });
      return;
    }
    try {
      const answer = await handler(params as PermissionRequest);
      // Hunks left out travel in the answer's _meta, where agents that do not know them look past it.
      const { rejectHunks, ...outcome } = answer as PermissionOutcome & { rejectHunks?: number[] };
      this.send({ jsonrpc: "2.0", id, result: { outcome, ...(rejectHunks?.length ? { _meta: { localcode: { rejectHunks } } } : {}) } });
    } catch (e: any) {
      const error: RpcError = typeof e?.code === "number" && typeof e?.message === "string"
        ? { code: e.code, message: e.message, ...(e.data !== undefined ? { data: e.data } : {}) }
        : { code: INTERNAL, message: e instanceof Error ? e.message : String(e?.message ?? e) };
      this.send({ jsonrpc: "2.0", id, error });
    }
  }
}
