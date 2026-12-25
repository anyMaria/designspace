# Designspace: Patch 4 plan, the creative playground

> After using v0.20.0 the owner asked for easier input beside the browser, templates for a series, videos from links, a
> notebook, and Apple Pencil writing on mood boards. They approved the plan on 2026-12-25: "start coding from a to z", with
> two conditions: the Pencil writing must be easy to turn off when it isn't needed, and everything works on every device.

| Part | Version | Status |
|---|---|---|
| 1. Quick add, and videos from links | v0.22.0 | Built |
| 2. Series templates | v0.23.0 | Not started |
| 3. Notebook | v0.24.0 | Not started |
| 4. Writing on boards with Apple Pencil | v0.25.0 | Not started |

`docs/PATCH_2_PLAN.md` §2.2–§2.5 (commands, looking at the app, gotchas) still apply.

## 1. Quick add, and videos from links

- **Quick add is the main window made small** (340 × 640), always on top at the right edge of the screen. The map stays loaded
  underneath, so there is one app, one database connection and one undo history. `src/features/quickAdd`,
  `src-tauri/src/quick_window.rs`.
- It takes drops, pastes, lists of links and notes, and puts them on the space chosen at the top. Links that are there
  already are skipped (`linkKey`).
- **Collect while I copy** adds each link or picture that is copied in any program. Other text is never added: it could be a
  password. It is off every time the app starts.
- **Ctrl + Shift + Space** opens it from any program (Settings → Content & network).
- **Files from links** (`src/features/downloads`):
  - An address that ends in a video or PDF extension is downloaded by the app.
  - Posts (Instagram, TikTok, YouTube Shorts, Facebook reels) go to JDownloader by themselves, once the owner has signed in.
  - Any other link goes there only when the owner asks: right-click → **Get the video or pictures**.
  - `items.kind` is written once, so a link can't turn into a video. New items take its place, with its title, note, tags,
    favourite, caption, connections and boards, and the link goes to the Trash. That is one undo step.
- **MyJDownloader** (`src-tauri/src/myjd.rs`): the owner chose their account over a direct connection. The password is never
  stored; `jd.json` in the app's local folder has the two keys made from it. JDownloader must run on the same PC, because the
  app picks up the files from its own `downloads` folder.
- On the phone and iPad, links are added as links. The PC turns them into their files when it is on.

**Owner checks**
1. Open Instagram in the browser, press Ctrl + Shift + Space, and drag a post into the small window.
2. Turn on Collect while I copy and copy three links. All three appear.
3. Settings → Content & network → sign in to MyJDownloader with JDownloader running. Paste a reel and wait for the video.
4. Go back to the full app. The window has its old size.
