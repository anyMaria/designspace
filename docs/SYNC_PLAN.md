# Designspace: phone and iPad

> The library on an iPhone and an iPad, kept the same as the one on the PC, through the owner's own Cloudflare account.
> Approved by the owner on 2026-12-25. Built in v0.20.0.

| | |
|---|---|
| Owner | @anyMaria |
| Status | Built. Waiting for the owner checks (§8) |

## 1. What the owner asked for
- Everything stored on each device, usable without internet, and the same everywhere.
- Adding, sorting and connecting on the phone and the iPad, videos included.
- Originals leave Cloudflare once they are on the PC. A lighter copy stays online, and the full file can be asked for.
- A warning before the free 10 GB are full.
- On the PC only the Windows app is used, never the web app. It may keep running after its window is closed (a setting).

## 2. The parts
| Part | Where | What it does |
|---|---|---|
| Worker | `cloud/src`, `wrangler.jsonc` | Serves the web app and `/api`. Keeps an ordered log of changes (SQLite in a Durable Object) and files (R2). Knows nothing about items or boards |
| Sync engine | `src/sync` | The same TypeScript on every device: reads, merges, sends, moves files |
| PC side | `src-tauri/src/sync.rs`, `src/platform/tauri/tauriSync.ts` | Rust holds the address and the key, and makes the requests |
| Web app | `src/web`, `src/platform/web` | SQLite in the browser's private file system, a service worker, the phone's screens. An iPad gets the PC's interface |
| Touch | `src/canvas/touchInput.ts` | One finger moves the map, two zoom, a tap selects, two taps open, holding still opens the menu. Something selected is dragged |

## 3. How changes travel
1. Triggers in migration `006_sync.sql` (generated from `src/sync/schema.ts`) note which field of which row changed, and when.
2. A device sends its changes only after it has read everyone else's (`pull_first`), so the log has one order.
3. Merging is per field: the latest change wins. Changing the title on the phone and the type on the PC keeps both.
4. A note whose text was changed on two devices keeps both: the older text becomes a new note, "Other version".
5. A new phone starts from a snapshot of the whole library, then follows the log. The log is emptied up to the snapshot.
6. If the PC puts a backup back, or is connected again, the library gets a new `epoch`: phones start over from it and add
   what they had not sent yet.
- **Devices may be updated one after the other.** One on an older version skips what it doesn't know. After its update it reads
  everything once more. Install the PC's version first: merging into `main` updates the web app at once.

## 4. How files travel
- A file added on a phone is stored there first. Its lighter copy goes up, then the original.
- The PC downloads the original, checks its SHA-256, puts it into the library folder, and only then confirms. After that
  Cloudflare lets go of the original, and then the phone does.
- What stays online: previews, and one lighter copy per file. Pictures up to 2048 px, videos in 720p H.264. Fonts, PDFs and
  small files are kept as they are.
- "Get original" asks the PC for the file. It stays online for a day.
- "Keep on this device" stores the lighter copy on the phone, for use without internet.
- Limits: a warning at 8 GB and at 9 GB; from 9.8 GB on new files wait on the device they were added on.
- Every six hours the PC compares its library with what is online and removes what no longer belongs there.

## 5. Who can get in
- No accounts. The PC claims the Worker with a long setup key that the owner stores in Cloudflare as the secret `SETUP_KEY`.
- A phone joins with a code from the PC: one use, ten minutes, and a limit on wrong attempts.
- Every device has its own token. Cloudflare stores only its hash. The PC can sign any device out.
- A Shortcut's key can only add things, and only the owner's devices can read. The key is part of the address that the Shortcut opens
  (`/api/send/<key>?<link>`), so only that address has to be pasted. The Worker keeps no log of addresses, and the key can be signed
  out like a device.
- Claude, once the owner connects it, reads and adds to what is shared with it: `docs/CLAUDE_PLAN.md`.
- Nothing secret is in this public repository.

## 6. Trying it without Windows or Cloudflare
```
pnpm sync:dev     # Cloudflare's local server with the web app, http://localhost:8787
pnpm build && pnpm preview --port 4173
```
Open `http://localhost:4173/?sync=dev` (plays the PC; the setup key is `designspace-local-setup-key`) and
`http://localhost:8787` in a phone-sized window. `tests/e2e/sync.spec.ts` does this by itself, `cloud/tests` runs the Worker
with several devices.

## 7. Setting it up on Cloudflare
1. Turn on R2 (Storage & databases → R2 → Overview).
2. Workers & Pages → Create application → GitHub → this repository. Name `designspace`; the other settings stay
   as they are, because `wrangler.jsonc` builds the web app itself. Every merge into `main` then updates the web app by itself.
3. The Worker's Settings → Variables and Secrets: a secret `SETUP_KEY` with the key from the PC (Settings → Phone & iPad).
4. On the PC, type the Worker's address and connect.

## 8. Owner checks
Copy the library folder somewhere safe before the first start of this version: automatic backups hold the database, not the
pictures and videos.

- [ ] Settings → Phone & iPad on the PC: connect to Cloudflare. It says "Up to date" after the first copies are made.
- [ ] iPhone: open the address in Safari, add it to the Home Screen, open it from there, type the code. The library appears.
- [ ] Take a photo and film a short video with the phone's + button. Both arrive on the PC, and the originals are in the
      library folder.
- [ ] Write a note in flight mode. It appears on the PC after flight mode is off.
- [ ] Play a video on the phone while the PC is off.
- [ ] "Get original" on a picture brings the full file.
- [ ] iPad: move around the map with one finger, zoom with two, drag a selected card, connect two cards.
- [ ] Close the PC's window with "Keep syncing when the window is closed" on. The icon next to the clock opens it again.
- [ ] Turn "Offline mode" on: nothing is synced until it is off again.

## 9. Not verified yet
Only the owner's devices can show these: conversion of 4K and HEVC videos on the iPhone and in WebView2, how much a Home
Screen app may store, the tray icon, and the first deployment on Cloudflare.

## 10. Later, if wanted
The Color studio on the phone, boards side by side, notifications.
