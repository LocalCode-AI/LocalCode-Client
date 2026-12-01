import { describe, expect, it } from "vitest";
import type { PermissionOutcome } from "../acp/types";
import { PermissionResolvers } from "./permissions";

describe("PermissionResolvers", () => {
  it("cancels the first question when a second arrives for the same session", () => {
    const r = new PermissionResolvers();
    const got: PermissionOutcome[] = [];
    r.set("s", (o) => got.push(o));
    r.set("s", (o) => got.push(o));
    expect(got).toEqual([{ outcome: "cancelled" }]);
    expect(r.resolve("s", { outcome: "selected", optionId: "allow" })).toBe(true);
    expect(got[1]).toEqual({ outcome: "selected", optionId: "allow" });
    expect(r.resolve("s", { outcome: "cancelled" })).toBe(false);
  });

  it("cancelAll resolves everything and reports the sessions", () => {
    const r = new PermissionResolvers();
    const got: string[] = [];
    r.set("a", (o) => got.push(o.outcome));
    r.set("b", (o) => got.push(o.outcome));
    expect(r.cancelAll()).toEqual(["a", "b"]);
    expect(got).toEqual(["cancelled", "cancelled"]);
  });
});
