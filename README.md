# Corkboard

A board app for planning shoots and films: notes, to-dos, columns, tables, links, images, files,
colour swatches, nested boards, templates and comments.

It runs on [PocketBase](https://pocketbase.io), a single program that stores the boards, keeps every
open device in sync, holds uploaded files, and handles sign-in.

## Layout

| Path | What it is |
| --- | --- |
| `pb_public/index.html` | The whole app (markup, styles and script in one file) |
| `pb_public/adapter.js` | Connects the app to PocketBase, and the sign-in screen |
| `pb_public/manifest.webmanifest`, icons | Lets phones and computers install Corkboard like an app |
| `pb_public/vendor/pocketbase.umd.js` | PocketBase's browser library (v0.29.0) |
| `pb_migrations/` | The database layout; PocketBase applies new files on start |
| `windows/install.ps1` | Sets Corkboard up on a Windows PC, and updates it later |

## Set up on the home server (Windows)

1. Install [Git for Windows](https://git-scm.com/download/win), then in PowerShell:
   `git clone https://github.com/<you>/corkboard.git C:\src\corkboard`
2. Install [Tailscale](https://tailscale.com/download) on the server and sign in with the same account as
   your other devices. In the Tailscale admin console, under DNS, turn on MagicDNS and HTTPS Certificates.
3. Open PowerShell as Administrator, then:
   ```
   cd C:\src\corkboard
   powershell -ExecutionPolicy Bypass -File .\windows\install.ps1
   ```
   It asks for the email and password you'll sign in with, then prints Corkboard's address,
   like `https://server-name.your-tailnet.ts.net`.
4. On each device (with Tailscale on), open that address and sign in. On a phone, use Share → Add to
   Home Screen (iPhone) or the ⋮ menu → Add to Home screen / Install app (Android).

### Reaching it from the phone (no VPN): corkboard.tgreene.dev

The phone can't run Tailscale alongside its content blocker (only one VPN app can run at a time), so it
reaches Corkboard through a Cloudflare Tunnel instead. Laptop and desktop keep using Tailscale.

- **Domain:** `tgreene.dev`, registered with Cloudflare. Each project gets a subdomain.
- **Tunnel:** Zero Trust → Networks → Tunnels → `corkboard`, running as the cloudflared Windows service on
  the server. Public hostname `corkboard.tgreene.dev` → HTTP `127.0.0.1:8090`.
- **Lock:** Zero Trust → Access → Applications → self-hosted app for `corkboard.tgreene.dev`. Policy:
  Allow, Emails = Tyler's email. Login method: One-time PIN. Session length: 1 month.
- **Limit:** Cloudflare's free plan caps one upload at 100 MB through this address. Upload big video
  files from a computer over Tailscale instead.
- **Adding another project later:** in the same tunnel, add a public hostname such as `cull.tgreene.dev`
  pointing at that project's port, and add it to the Access application (or create a new one).

### Moving boards over from the Claude version

In the Claude version, Settings → Export everything… downloads a .zip of your boards, cards, templates,
comments and files. In the new Corkboard, Settings → Import… and choose that file. Import only once.

### Updating

Double-click **Update Corkboard** on the server's desktop and approve the administrator prompt. It pulls
the newest version from GitHub and reinstalls; your data in `C:\Corkboard\pb_data` is kept. The same by hand:

```
cd C:\src\corkboard
git pull
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1
```

### Backups

PocketBase makes a backup every night at 3:00 in `C:\Corkboard\pb_data\backups` and keeps the last 3.
Copy that folder to another drive or cloud storage now and then; the admin dashboard
(`http://127.0.0.1:8090/_/` on the server) can also restore one.

## Working on it with Claude

Run PocketBase locally from the repository folder:

```
pocketbase serve --dir pb_data --publicDir pb_public --migrationsDir pb_migrations
pocketbase superuser upsert you@example.com a-long-password --dir pb_data
```

Then make an account in the dashboard (http://127.0.0.1:8090/_/ → users → New record) and open
http://127.0.0.1:8090. Changes to the database layout go in a new file in `pb_migrations/`; never edit
one that has already run on the server.

## Developing

Before committing any change under `pb_public/`, run `python3 scripts/stamp-build.py`. It writes a build id into `index.html`, which Settings → "Check for updates" compares with the copy the server is serving.

## Quick notes and the Inbox

The pencil button (first in the toolbar) opens a quick-note sheet: text plus photos or videos. A capture is saved on the device first (IndexedDB) and filed into the built-in **Inbox** board once the app can reach the server, so it works with no signal. A small service worker (`sw.js`) keeps the app shell available offline. On the computer, open a card's ⋯ menu and choose **Move to board…** to file it. The installed app also has a long-press shortcut ("Quick note") and appears in the phone's Share menu for text and links; Android refreshes these a little while after the manifest changes.

## Trash

Deleting a card, note or board moves it to the trash (the trash button, bottom left on a computer, and in the bottom bar on a phone) for 30 days. Everything deleted together is restored together; if its board is gone it comes back on Home. "Delete forever" and "Empty trash" remove the records immediately and also delete uploaded files nothing else uses. Anything older than 30 days is purged the next time the app is open. Nightly backups of the database folder still contain deleted data until they rotate out.

## Undo and redo

Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes the last change: adding, deleting, moving or editing cards and boards. There are buttons in the top bar on a computer and in the bottom bar on a phone, greyed out when there's nothing to undo or redo. History lives in the open page (up to 100 steps) and starts fresh on reload. Changes that arrive from other devices aren't part of your history. While you're typing inside a card, Ctrl+Z undoes the text as usual.

## Duplicate board, print and PDF

A board card's ⋯ menu has **Duplicate board** (copies the board, everything inside it and any nested boards; uploaded files are shared, not copied twice) and **Print / save as PDF…**. Ctrl/Cmd+P, or Settings → "Print / PDF of this board…", does the same for the board you're on. Choose "Whole board on one page" or "Full size across pages", then pick a printer or "Save as PDF" in the browser's print window. Nothing extra is installed for this; it uses the browser's own print.

## Tables: rows and columns

Hover a table card and small grip icons (the same dots as in lists) appear for the row and column you are pointing at (or typing in), centered above the column and beside the row. Click a handle to select that whole row or column and get a menu: insert before or after, move, or delete. Drag a handle to move it; a line shows where it will land.

## Link previews

When you add a link card, the server reads the page and fills in its title, site name, author and description, plus a thumbnail when the page offers one. YouTube, Vimeo, Spotify and SoundCloud links use the site's own preview service, so you get the video title and uploader. This happens in `pb_hooks/linkmeta.pb.js` (no extra install). It refuses addresses on your own network. Links you'd already added are filled in once, in the background, the first time the app opens after this update. A link card's ⋯ menu has **Refresh link info**; it only replaces the title if you haven't renamed it.

## Doc cards (long-form writing)

**Doc** (or press `D`) adds a card that looks like a small sheet of paper: the title and the start of the text, with the word count underneath. Drag the corner to make it wider or taller. Double-click it (or tap it on a phone, or press Enter when it's selected) to open the editor in a popup. The expand button makes it full screen; Esc closes it. Everything saves as you type.

- **Formatting:** the toolbar has block styles, bold, italic, underline, strikethrough, highlight (click again to remove it), links, text alignment, lists, checklists, quotes and dividers. Drag a divider up or down to move it. Press `/` on an empty line for the block menu, or use Markdown shortcuts: `# `, `## `, `### `, `- `, `1. `, `[] `, `> ` and `---` then Enter. Ctrl/Cmd+K adds a link; Ctrl/Cmd+Z and Shift+Z undo and redo inside the doc.
- **Script blocks:** Scene heading, Action, Character, Dialogue, Parenthetical and Transition live in the `/` menu and the block dropdown. Typing `INT. ` or `EXT. ` at the start of a line makes a scene heading. Enter moves on to the logical next block (character → dialogue → character), and Tab cycles the current block's type.
- **Export:** the ⋯ menu in the editor saves Markdown, plain text, or a `.fountain` file (the plain-text screenplay format that Final Draft, Fade In, Highland and others import), and prints or saves a PDF.

Docs are stored as simple, cleaned-up HTML inside the card, so there's nothing extra to install and they sync, duplicate, go in the trash and save into templates like any other card.

## Due dates, reminders and notifications

Any card's ⋯ menu has **Set due date / reminder…**. A due date shows as a small bell on the card (amber today, red when overdue) that expands to the full date on hover. The bell button in the top bar opens **Reminders**: everything due, grouped Overdue / Today / Upcoming, with Edit and Done.

Each item inside a to-do list can have its own due date and reminder too: tap the small clock on the row (or use the same dialog). The row's bell turns accent-colored (and stays visible) and shows the date on hover, and ticking the item off clears it from Reminders.

**Push notifications** reach a device only after you turn them on there: bell → "Turn on notifications" (Chrome on Android, installed or not; it needs the https address). Each device subscribes separately. "Send a test" checks the whole chain.

How it works, so you know what's running: `pb_hooks/reminders.pb.js` runs inside PocketBase and wakes once a minute, finds cards whose reminder time has arrived, and hands each notification to `pb_hooks/bin/corkboard-push.exe`, a small helper (source in `tools/push`, standard library only) that encrypts it and sends it to the browser's push service (Google's for Chrome). There's no extra account, scheduled task or password. The server's push key is created on first use in `pb_data/vapid.json`; keep it with your backups, because changing it means each device has to turn notifications on again. Sent reminders are logged in a private `push_sent` table so one is never sent twice. If the PC is off at the reminder time, it's sent when it comes back on, as long as that's within 12 hours of the due time.

Rebuilding the helper after editing it: `cd tools/push && GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o ../../pb_hooks/bin/corkboard-push.exe .` (`go test` checks the encryption against the RFC 8291 example).
