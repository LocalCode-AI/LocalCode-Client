/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Dev bridge base URL when running outside Tauri. */
  readonly VITE_BRIDGE_URL?: string;
  /** The agent version this build bundles (src-tauri/resources/agent/VERSION); empty without a bundle. */
  readonly VITE_AGENT_VERSION?: string;
  /** The CLI commit this build bundles (src-tauri/resources/agent/COMMIT); empty without a bundle. */
  readonly VITE_AGENT_COMMIT?: string;
}
