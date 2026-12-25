# Designspace: Patch 4 plan, the creative playground

> After using v0.20.0 the owner asked for easier input beside the browser, templates for a series, videos from links, a
> notebook, and Apple Pencil writing on mood boards. They approved the plan on 2026-12-25: "start coding from a to z", with
> two conditions: the Pencil writing must be easy to turn off when it isn't needed, and everything works on every device.

| Part | Version | Status |
|---|---|---|
| 1. Quick add, and videos from links | v0.22.0 | Built |
| 2. Series templates | v0.23.0 | Built |
| 3. Notebook | v0.24.0 | Built |
| 4. Writing on boards with Apple Pencil | v0.25.0 | Built |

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

## 2. Series templates

- A **series** has a name, a creator, a topic, tags, and **parts** in order. Each part has its files or links, a title, and the
  fields of the series' template. `src/features/series`, `src/commands/seriesCommands.ts`, tables `series` and `series_parts`,
  `items.part_id`.
- Three templates come with the app: Educational series, Tutorial course (parts can be ticked off) and Style study. A series
  has its own copy of its template, so its fields can change without touching other series, and it can be saved as a new
  template.
- **What is added while a series is open becomes its next part**, one undo step for all of it: files, links, pasted pictures.
  Quick add has the same with **Part of**. A link that is in the library already joins the series.
- The creator and the tags of a series are given to every item, also to the ones added later.
- **On the Library map a series is one stack** (its first item with the others behind it). A click chooses all of it, a
  double-click opens it, and dragging moves all of it. On a board the parts stay apart and show their number; **Line up**
  puts them in one row.
- Removing a part or a series never removes its items. A removed series can be restored from the list.
- The same screen is used on the PC, the iPad and the phone (Boards → Series).

**Owner checks**
1. Top left → Series → New series → Educational series. Paste three Instagram links. They are parts 1, 2 and 3.
2. Fill in the key points of a part, set the creator, and add a tag. The tag is on every item.
3. Close it. The Library map shows one stack with the name of the series. Double-click opens it.
4. Open Quick add, choose the series under Part of, and add another post. It is part 4.

## 3. Notebook

- **Notebooks and pages**, two levels (the owner's choice). One click: the notebook button at the top left, or the Notebook tab
  on the phone. `src/features/notebook`, `src/lib/pages.ts`, `src/lib/tiptap/pageNodes.ts`, table `notebooks`.
- **A page is an item of kind `note` with a `notebook_id`.** Search, syncing, connections, hashtags and board cards work for it
  without code of their own. Pictures dropped on a page are items with a `notebook_id` too, and are on no map, in no list and
  not in the Inbox.
- **Writing:** headings, lists, to-do lists, sections that fold, quotes, code, bold and italic. `/` lists the blocks and `@`
  names an item or another page. Everything is also a button, for phones and tablets. Links open in the browser.
- **Pictures, videos and PDFs** are dropped, pasted, chosen from the device, or taken from the library, in three sizes. A tap
  opens them in Focus view.
- **Connections appear by themselves:** a page is connected to what it shows or names. An item's Details and other pages list
  it under **Mentioned in**, and the lines show on a board that has both.
- **Put on …** places a page as a card on the open space. A double-click opens it in the notebook.
- **From the map:** right-click → **Add to a page…**
- A page saves itself. Everything written in one visit is one undo step. A page goes to the Trash with the pictures that are only
  on it, and Restore brings them back. Removed notebooks are at the bottom of the list.

**Owner checks**
1. Click the notebook button, make a notebook for a tool you are learning, and write a page. Try `/`, `@` and a to-do list.
2. Drop a screenshot on the page and change its size. It is not on the Library map.
3. Click an item you named with `@` on the map. Its Details say **Mentioned in** with the page.
4. Put the page on a mood board and double-click it.
5. Open the same page on the phone and add a line. It appears on the PC.

## 4. Writing on boards with Apple Pencil

- **Pen, highlighter, eraser and a loop that chooses writing**, eight colours and three widths. The pen in the dock (`W`), or
  at the top on the phone, starts and stops it. On a board an Apple Pencil starts writing by itself.
  `src/features/ink`, `src/lib/ink.ts`, `src/state/inkUiStore.ts`, table `ink`.
- **One button, the eye beside the pen (`Shift+W`), hides everything that was written and shows it again.** While it is hidden
  the Pencil is a pointer. Each device remembers its own choice.
- **Fingers:** once a Pencil was used on a device, fingers only move and zoom the board, and a resting hand does nothing.
  Without one, one finger writes and two fingers zoom. The mouse writes too, and Space moves the board.
- Each line is one undo step. The eraser takes whole lines. Chosen writing can be moved, made larger from its corner,
  recoloured or deleted.
- Lines are in the board's own units, so they stay where they are when zooming. "Show everything", exports of a whole space and
  copies of a board include them. Hidden writing isn't exported.
- **On notebook pages** there is a Drawing block with the same pen, highlighter and eraser. It is as wide as the page on every
  device.

**Owner checks**
1. On the iPad, open a mood board and write on it with the Pencil. Rest your hand on the screen while you write, then move the
   board with a finger.
2. Tap the eye. The writing is gone, and the Pencil chooses things like a finger. Tap it again.
3. Choose the loop, draw around a word, and drag it somewhere else. Change its colour.
4. Look at the same board on the PC and on the phone.
5. On a notebook page, type `/drawing` and sketch something.
