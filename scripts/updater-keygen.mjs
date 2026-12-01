// npm run updater:keygen. Prints how the updater key is replaced; it never creates or touches a
// key itself, because a new key cuts every installed app off from updates.

console.log(`The updater key of LocalCode Desktop exists already.

  Public key:  src-tauri/tauri.conf.json, plugins.updater.pubkey (built into every app)
  Private key: the GitHub secrets TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD,
               which sign the updates of every release

WARNING: a new key breaks updates for every installed version. An installed app only accepts
updates signed with the key it was built with, so it would never update again, and its users
would have to download the next version by hand.

Replace the key only when the private key is lost or has leaked:

  1. npx tauri signer generate -w ~/.tauri/localcode-desktop.key
     (choose a password; the private key and the .pub file land in ~/.tauri/)
  2. Paste the public key (the content of ~/.tauri/localcode-desktop.key.pub) into
     src-tauri/tauri.conf.json under plugins.updater.pubkey.
  3. In the repository settings (Secrets and variables > Actions), set TAURI_SIGNING_PRIVATE_KEY
     to the content of ~/.tauri/localcode-desktop.key and TAURI_SIGNING_PRIVATE_KEY_PASSWORD to
     its password.
  4. Never commit the private key. Keep a backup of it and its password outside the repository.
  5. Raise the version, release it, and tell users to install that version by hand once.`);
