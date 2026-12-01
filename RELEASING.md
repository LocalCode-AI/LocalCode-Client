# Releasing LocalCode Desktop

How the release workflow works is in the README under "Releases and updates". This file is the order to follow, first of all for v0.1.0.

## The first release, in this order

Every push to `main` runs `.github/workflows/release.yml`. The run is fail-safe: a missing step makes it fail before anything is published, or publishes a release that installed apps are never offered as an update. A published version cannot be changed afterwards, so do these steps in this order.

1. **Push and release the CLI.** The app starts its bundled agent with `localcode acp`. The `acp` mode (and the hub and skills work) is not on `main` of [LocalCode-AI/LocalCode](https://github.com/LocalCode-AI/LocalCode) yet, which is 0.10.0. Commit and push it there, and publish the CLI release (for example `localcode-agent-v0.11.0`). Until then the bundle script's smoke test fails on all three systems and nothing is published.
2. **Pin `cli.ref`.** In `scripts/agent-version.json`, set `cli.ref` to that tag (or its commit SHA) instead of `main`, so a rebuild bundles the same agent. To try it on this machine first, run `node scripts/bundle-agent.mjs`: it builds the pinned ref and starts the agent in `acp` mode.
3. **Set the two secrets and the Actions permission** in [LocalCode-AI/LocalCode-Client](https://github.com/LocalCode-AI/LocalCode-Client):
   - Settings > Secrets and variables > Actions: `TAURI_SIGNING_PRIVATE_KEY` (the content of the private key file) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Without them v0.1.0 has no `latest.json`, and its "Check for updates" says that no update information was found until a later release has one. Never commit the key.
   - Settings > Actions > General > Workflow permissions: "Read and write permissions". Without it the run stops at "Create the draft release" with "Resource not accessible by integration".
   - Leave "Release immutability" (Settings > General > Releases) off; it would stop the `main` prerelease from being replaced.
4. **Push the client** to `main`. `package.json` says 0.1.0 and there is no tag `v0.1.0` yet, so the run publishes LocalCode Desktop v0.1.0.
5. **Check the first run.**
   - `prepare` says "Publishing the release v0.1.0." and names the CLI commit of the pinned tag, with no warning about a branch.
   - In each `build` job, "Bundle the agent" ends with `agent <version> (commit <sha>)`, without `-dirty`.
   - Installers: `publish` finds all six (`LocalCode-Desktop-Setup-<version>.exe`, `_x64-setup.exe`, `_x64_en-US.msi`, `_universal.dmg`, `_amd64.AppImage`, `_amd64.deb`), and the release page lists them with their `.sig` files, `latest.json` and `SHA256SUMS.txt`. In the Windows `build` job, "Build LocalCode Setup and upload it to the draft release" names the NSIS setup it carries.
   - Node exec bits: "Check the bundled node" shows `node v24...` for the `.deb` and the AppImage on Linux, and for the `.app` and the `.dmg` on macOS. That means `agent/node` is executable and runs in each. On macOS it also shows `lipo` with `x86_64 arm64` and `Signature=adhoc`.
   - latest.json URLs: "Point latest.json at the release and check it" prints `latest.json` with every URL under `https://github.com/LocalCode-AI/LocalCode-Client/releases/download/v0.1.0/`, and "Check the published update URLs" prints a `Downloads:` line for each file. Then open <https://github.com/LocalCode-AI/LocalCode-Client/releases/latest/download/latest.json> yourself: `"version": "0.1.0"`, the platforms `windows-x86_64`, `windows-x86_64-msi`, `darwin-aarch64`, `darwin-x86_64` and `linux-x86_64`, and no URL with `untagged` or `api.github.com` in it.
   - Install it on each system. Settings > About shows the bundled agent's commit without `-dirty`.

If a build or check fails before "Publish", nothing is published and the next run deletes the leftover draft. Fix the cause and push again, or use "Re-run all jobs" (not "Re-run failed jobs").

The one exception is "Check the published update URLs", which runs after publishing. If only that step fails, the release is already public: open its `latest.json`, fix the URLs by hand, and upload it again in place of the old one.

## Every release after that

1. When the agent changed, release the CLI first and pin `cli.ref` to its new tag.
2. Raise `version` in `package.json` and push to `main`. The commit subjects since the last `v*` tag become the release notes and the "What's new" of the update banner.
3. Check the run as in step 5 above.

Test the first update by hand once: install v0.1.0, publish v0.1.1, then in v0.1.0 use Settings > About > "Check for updates", "Update" and "Restart now", and check that About shows 0.1.1 afterwards.
