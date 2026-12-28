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
| 5. Second round, after the owner used it on the PC and the iPad | v0.26.0 | Built |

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
- **The parts stay where they are on every map** and show their number; **Line up** puts them in one row. Since v0.29.2 one
  stacked card per series on the Library map is a choice (Settings → Canvas), off at first: it looked as if the items had
  disappeared. A click on a stack chooses all of it, a double-click opens it, and dragging moves all of it.
- Removing a part or a series never removes its items. A removed series can be restored from the list.
- The same screen is used on the PC, the iPad and the phone (Boards → Series).

**Owner checks**
1. Top left → Series → New series → Educational series. Paste three Instagram links. They are parts 1, 2 and 3.
2. Fill in the key points of a part, set the creator, and add a tag. The tag is on every item.
3. Close it. The Library map still shows every post, with its number in the series.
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

## 5. Second round (v0.26.0)

What the owner asked for after a day with v0.25.0. Where it differs from parts 1 to 4, this part counts.

**Writing**
- **Hold still at the end of a stroke** and it becomes a clean line, arrow, circle, triangle, square, polygon or star. Moving
  on without lifting stretches it. `src/lib/shapes.ts`, `src/features/ink/growingLine.ts`.
- **Own colours**, up to eight, synced (`settings.inkColors`, migration 008).
- **The eraser** takes the whole line, or only what it rubs over (`rubOut`). Both work on boards and on notebook pages.

**Notebook**
- **It opens on the page that was open last**, ready to type. **New page** is one tap, and a page needs no title.
- **Handwriting goes anywhere on a page.** A Pencil writes at once. A finger or the mouse writes after **Write by hand**. The
  writing becomes a drawing block between the text where it was written. `src/features/notebook/pageInk.ts`.
- **Notebook** in an item's properties puts it in a notebook (on its page **Collected**) or on a page, or makes a notebook.

**Series**
- **Series is a field in the item's properties**, with the fields of its template under it. The button at the top is
  **Templates**.

**Converting links**
- **All links are handed to JDownloader at once.** One question every three seconds asks about all of them. Only the app's own
  downloads take turns.
- **More links convert by themselves** (`isVideoPage`): also ordinary YouTube, Vimeo, X, Threads, Pinterest, Reddit, Twitch
  clips, Dailymotion and Facebook videos. Every other link has a button.
- **The button is on the link** in its properties, in Focus view and in Quick add, and for many at once in the properties of a
  selection, the right-click menu, Quick add and Settings. When it didn't work, the reason is there with **Try again**.
- **On the phone and iPad** the button leaves a mark on the link (`link_meta.files`), and the PC converts it.
- Without being asked, nothing over 500 MB is downloaded: the link says so and offers **Get it anyway**.
- **The link stays with the video** (`source_url`), with its caption: **Open on …** is in the properties, in Focus view, in Quick
  add and in every part of a series. The video keeps the date of the link.

**Thumbnails**
- **Any moment of a video, or a picture, can be its thumbnail**: in the properties, in Focus view (**Use this moment as the
  thumbnail**), by right-click, or by clicking the picture in Quick add. A converted post starts with the picture that its
  author chose, when there is one.

**Quick add**
- **It floats in a corner**, always opens at its small size, and goes to the next corner with one button.
- **A series can be chosen or made in it**, and what was just added shows the fields of the template.
- **Full screen, add details** keeps it open over the whole app, with everything about one item beside the list. **Finish** goes
  back to the map.

**Owner checks**
1. On the iPad, draw a square with the Pencil and keep still at the end. Try a circle and a star. Choose your own colour, and
   try both erasers.
2. Open the notebook and just type. Then write under it with the Pencil.
3. Click something in the library. In its details, choose a series and a notebook.
4. Open Quick add, choose a series, and paste several links. Fill in the fields while they convert.
5. Press Full screen, add details. Choose another thumbnail for a video. Press Finish.
6. Find a link that was not converted. It says why, and Try again is under it.
7. On the phone, press the convert button on a link. With Designspace and JDownloader open on the PC, it becomes the video.

## 6. Third round (v0.29.0)

Asked for on 2026-12-26, after trying v0.27 on the PC and the iPad.

**Put right**
- [x] **The picture at the top of the details is back.** It gave up its height when the fields under it needed more room.
  Videos and PDFs have it too.
- [x] **Part numbers, video lengths, page counts and stars are on the cards again.** They were only drawn on cards with text.
- [x] **Links are no longer replaced by the icons of their page** (32 × 32 pictures with the same name). Links this happened to
  come back once, by themselves, with Undo (`pageIcons.ts`).
- [x] **The app doesn't go blank.** The map comes back when the graphics card takes it away, and a screen that fails has a button
  to open it again.
- [x] **Labels stay on the screen**, wherever the button is.
- [x] **Writing by hand on an iPad isn't turned into typed text.** While a tool is chosen, the page can't be typed on.

**Links**
- [x] **What is still a link has a dashed line around it** and says so, on the map and in lists (`stillLink.ts`).
- [x] **A video doesn't wait for its subtitles**, and JDownloader's own reason is shown when it fails.
- [x] **Links wait for JDownloader.** When it was closed, they are tried again by themselves once it runs.

**Series**
- [x] **Series in the connections.** While it is on, every part is on the Library map by itself, with lines between them. It
  doesn't count toward the three. The parts are also in the details of each item.

**Notebook**
- [x] **Covers:** a color, one of your own, or a picture from the library or the device. **All notebooks** shows them side by side.
- [x] **Icons** (emoji) for notebooks and pages.
- [x] **An @ reference can be the picture itself**, and a link again, back in its sentence.
- [x] **A page on the map is a small preview** with its first picture. **Put back in the notebook** takes it off the map, and so
  does Delete. A note on the map can move to the notebook.

**Owner checks**
1. Install on the PC first. Then choose covers and icons, on any device.
2. Click a picture on the PC. Its preview is at the top of the details.
3. Press the pencil button in the notebook on the iPad and write. It stays handwriting.
4. Type @ and a name on a page. The small picture button beside the name puts the picture there. The @ button on the picture turns
   it back into a link.
5. Open Connections and turn on Series.
6. Right-click a page on the map and choose Put back in the notebook.
7. Share a YouTube link from the phone. With Designspace and JDownloader open on the PC, it becomes the video. If it stays a link,
   the reason is in its details.

## 7. Which links are converted (v0.30.0)

- [x] **Convert** or **Keep as a link** for each link: in Details, the right-click menu, Quick add, the card at the bottom right and
      on the phone, also for several at once.
- [x] A setting for which new links are converted by themselves.

**Owner checks**
1. Paste a YouTube link. The app asks. Choose **Keep as a link**: the dashed line goes away, also after a restart.
2. Paste an Instagram link. It becomes a video by itself.
3. Settings → Content & network → **Convert new links by themselves**: choose another answer and paste a link again.
