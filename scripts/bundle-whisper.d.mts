// Types for what bundle-whisper.mjs exports, for its tests.

export type WhisperPlan =
  | { kind: "zip" | "tar"; archive: string; exe: string }
  | { kind: "source"; arch: string; exe: string };

export const PINS: Record<string, string>;
export const MODEL: string;
export function whisperPlan(target: string): WhisperPlan;
export function keep(name: string): boolean;
export function hostTarget(platform?: string, arch?: string): string;
