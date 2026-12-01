# App icon sources

- `app-icon.svg`: Windows and Linux (tile fills most of the canvas).
- `app-icon-mac.svg`: macOS (standard 824 px tile inside 1024 px, so it sits right in the Dock).

Regenerate:

```
npx tauri icon src-tauri/icons/source/app-icon-mac.svg -o /tmp/mac-icons
npx tauri icon src-tauri/icons/source/app-icon.svg
cp /tmp/mac-icons/icon.icns src-tauri/icons/icon.icns
```

Then delete the generated `android` and `ios` folders (desktop only).
