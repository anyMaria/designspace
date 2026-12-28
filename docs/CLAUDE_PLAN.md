# Designspace: Claude helps with research

*Asked for on 2026-12-25: "when I'm speaking to Claude he can go and write in the notebook and also add images in a mood board
with tags … but he only reads and touches the stuff I instruct him". Built in v0.27.0.*

## 1. What it does

- The owner's Cloudflare Worker is also a **custom connector for Claude**, so it works in the Claude app on the phone, on the web and
  on a computer.
- **"Share with Claude" is a switch on each notebook and mood board, off at first.** Claude sees only those, not even the names of the
  rest. The Library map can't be shared.
- **Claude can read, add and tag. Nothing it can use deletes, replaces or moves.**
- **What it adds is marked**: the tag "Claude", and a line "Written by Claude · date" on pages. The app says what was added, with
  **Undo** (to the Trash) and **Show**.

## 2. The parts

| Part | Where |
|---|---|
| Shapes that the app and the Worker share | `src/sync/claudeTypes.ts` |
| Signing in (OAuth) and the page that asks for the code | `cloud/src/claude/auth.ts`, `page.ts` |
| The protocol (MCP, one request and one answer) and the tools | `cloud/src/claude/mcp.ts`, `tools.ts` |
| Fetching pictures that Claude adds | `cloud/src/claude/pictures.ts` |
| The shared copies and the list of what Claude did | `cloud/src/claude/store.ts` |
| Making the shared copies from the library | `src/sync/claudePlaces.ts` |
| Doing what Claude did in the library | `src/sync/claude.ts`, called by `src/sync/engine.ts` |
| Pages as Markdown, and back | `src/lib/markdown.ts` |
| Settings → Claude, and the switches | `src/features/claude` |

## 3. How it travels

1. After every sync, a device puts a copy of each shared place in the Worker (`claude_places`), when it changed. Every device makes
   the same copy, so they don't take turns. A switch that is turned off takes the copy away with the next sync. Without Claude
   connected nothing is put there.
2. Claude reads those copies. A picture it looks at is the 512 px preview that is online for the phone anyway.
3. What Claude adds goes into a list (`claude_ops`), and into the shared copy at once, so Claude can go on with it. The Worker fetches
   the pictures (up to 20 MB each) and keeps them until a device has them.
4. The next device that syncs takes the list, in order, writes each step in one transaction, and says it is done. Doing a step twice
   changes nothing. A step that fails five times is dropped, because the rest waits for it.
   **Links to what is there already** (v0.28.0): `[name](item:<id>)` names a shared item or page like @ does, and `![name](item:<id>)`
   shows it. The Worker lets only ids through that are shared, and gives such a step only to an app that knows these links.
5. From there it is ordinary library data and syncs to the other devices.

## 4. Who can get in

- Claude signs in with OAuth (PKCE, S256). Instead of a password the owner types an eight-letter code that the app shows. It works once,
  for ten minutes, and ten wrong guesses cancel it.
- Only Claude's own address and a program on the owner's computer (Claude Code) can be sent back to.
- Tokens are kept as hashes. One lasts an hour and is renewed for up to 90 days without use. **Disconnect Claude** ends all of them
  and removes the shared copies.
- A device's key doesn't open `/mcp`, and Claude's doesn't open anything else.
- The Worker fetches only public web addresses, only pictures, and only when Claude adds them.

## 5. Owner checks

1. On the PC, iPad or iPhone: Settings → Claude. Copy the address. In Claude: Customize → Connectors → Add custom connector, and
   paste it.
2. Press **Connect** in Claude. In Designspace press **Connect Claude**, and type the code on the page that Claude opened.
3. Turn on the switch of one notebook and one mood board. In Claude, ask which ones it can see. It names only those.
4. Ask it to find a few examples of something, put them on the board with tags, and write a page about them.
5. Open Designspace. A message says what Claude added. Look at the board and the page, and try Undo.
6. Turn a switch off, wait a moment, and ask Claude again: it can't see it.

## 6. Not verified yet

- The real Claude app with the real Worker. Tests play Claude's part, with the sign-in and the protocol as Claude's documentation
  describes them.
- How many sites let the Worker fetch their pictures. Instagram and Pinterest often refuse; then the page is added as a link, which the
  PC turns into its picture or video as usual.
