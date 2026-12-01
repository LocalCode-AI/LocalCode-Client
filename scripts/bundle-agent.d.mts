// Types for what bundle-agent.mjs exports: the tests and vite.config.ts import it.

export interface NodeArchive { platform: string; name: string; dir: string; member: string }
export interface NodePlan { binary: "node" | "node.exe"; combine: "lipo" | null; archives: NodeArchive[] }

export function nodePlan(target: string, version: string): NodePlan;
export function hostTarget(platform?: string, arch?: string): string;
export function parseShasums(text: string): Map<string, string>;
export function pinnedSha(pins: Record<string, string> | undefined, archive: NodeArchive, sums: Map<string, string>): string;
export function loadAgentVersionEnv(): void;
export function localCommit(dir: string): string;
