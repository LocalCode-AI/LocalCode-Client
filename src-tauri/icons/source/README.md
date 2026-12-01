# App icon sources

- `app-icon.svg`: Windows and Linux (tile fills most of the canvas).
- `app-icon-mac.svg`: macOS (standard 824 px tile inside 1024 px, so it sits right in the Dock).
- `app-icon-christmas.png`, `app-icon-mac-christmas.png`: the holiday icon (the L with a Santa hat), same tiles. The icons in `src-tauri/icons` are generated from these right now. After the season, regenerate from the two SVGs above.

Regenerate:

```
npx tauri icon src-tauri/icons/source/app-icon-mac.svg -o /tmp/mac-icons   # or app-icon-mac-christmas.png
npx tauri icon src-tauri/icons/source/app-icon.svg                    # or app-icon-christmas.png
cp /tmp/mac-icons/icon.icns src-tauri/icons/icon.icns
```

Then delete the generated `android` and `ios` folders (desktop only).
