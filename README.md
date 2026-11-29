# Bookroom

A personal library for the books on your shelves. Scan a book's barcode and Bookroom looks it up, files it on the shelf you're scanning, and remembers where it lives.

Bookroom is a Windows desktop app (Electron + React + TypeScript). Everything stays on your PC in one SQLite file. It replaces the old single-file `Bookroom.html`, which is kept in `legacy/` as the reference spec.

## Features

- **My collection, Wish list, All records**: search by title, author, ISBN, subject or shelf. Sort and filter, in a grid or list view.
- **Shelves & sections**: name rooms and bookcases, put shelves in bookcase order, and rename or remove them. A "No location yet" view lists owned books that aren't on a shelf. *Scan this shelf* starts scanning straight onto a shelf.
- **Barcode scanning from any screen**:
  - Works with USB, 2.4 GHz and Bluetooth "keyboard" scanners.
  - Scans are told apart from typing by keystroke speed, so a scan never ends up in a search box.
  - Batch queue with covers, duplicate detection, sounds, Undo, and Owned / Wish list and shelf choices for each book.
  - Mass-market paperback UPCs can be paired with the ISBN printed inside the book.
- **ISBN handling**:
  - ISBN-10 and ISBN-13 checksums, with 10↔13 conversion.
  - The 2- and 5-digit price add-ons are ignored.
  - ISSN, ISMN and product barcodes are rejected with a plain message.
- **Lookups**:
  - Open Library first, Google Books as a fallback.
  - Results are cached in SQLite, cover images are cached on disk for offline viewing, and Bookroom backs off politely when it's rate-limited.
  - When you're offline, lookups wait and retry automatically. You can always type the details yourself.
- **Discover**: suggestions based on your authors, subjects and ratings, with optional extra results from Open Library. "By author" lists an author's books and marks the ones you own.
- **Import & backup**:
  - Goodreads CSV import, with a preview before anything changes.
  - Backup and restore in the same JSON format the old app used.
  - Migration from the old app.
  - The Danielle Steel checklist.
- **Book details**: cover, edition, where to find it (click to jump to the shelf), more than one shelf for multiple copies, star rating, subjects, notes, shop links, and Undo after removing a book.

The look is an old-world library: parchment, oxblood leather, antique-gold filigree and an original lion crest. Text and buttons are large and high-contrast for comfortable reading.

## Running and building

You need Node.js 22 or newer (developed on Node 24). No Rust, Python or Visual Studio is needed, because storage uses Node's built-in `node:sqlite` and has no native modules to compile.

```bash
npm install
npm run dev          # start the app with hot reload
npm run build        # compile main, preload and renderer into out/
npm start            # run the compiled app
npm run dist         # Windows installer + portable .exe in release/
npm run dist:dir     # unpacked app only (release/win-unpacked) — quickest to try
```

`npm run dist` produces:

- `release/Bookroom-Setup-<version>.exe`: an installer. You can choose the install folder, and it adds Start menu and desktop shortcuts.
- `release/Bookroom-<version>-portable.exe`: a single file that runs without installing.

The builds are x64 and also run on Windows on ARM. They aren't code-signed, so the first time you run one, Windows SmartScreen may say "Windows protected your PC". Choose **More info → Run anyway**.

### Quality checks

```bash
npm run typecheck    # TypeScript, main + renderer
npm run lint         # ESLint
npm test             # Vitest: ISBN, scan detection, importers, merge rules, SQLite layer, lookups
npm run smoke        # builds, then drives the real app with Playwright (19 end-to-end checks)
SMOKE_EXE=release/win-unpacked/Bookroom.exe node scripts/smoke.mjs   # same, against the packaged build
```

The smoke test uses a throwaway data folder (`BOOKROOM_USER_DATA`) and canned lookups (`BOOKROOM_LOOKUP_FIXTURES`), so it never touches your library or the network. Set `SMOKE_SHOTS=<folder>` to keep its screenshots.

`npm run icons` regenerates `build/icon.png` from the lion crest.

## Setting up the barcode scanner

Most handheld scanners act like a keyboard: they type the digits very quickly, then press Enter. Bookroom listens on every screen. You don't need to click into a box first, and a scan made while a search box has focus won't leave digits in it.

1. **Connect it.** Use the USB cable or the scanner's wireless dongle (it just works), or Bluetooth (pair it in *Windows Settings → Bluetooth & devices*, in HID/keyboard mode).
2. **Check two settings in the scanner's manual.** Both are usually set by scanning a configuration barcode printed in the manual:
   - Keyboard language: **US** (or the same as your Windows keyboard).
   - Suffix / terminator: **Enter (CR)**. Tab or no suffix also work. Pick the matching option in *Settings → Barcode scanner*.
3. **Test it.** Open *Settings → Test your scanner* and scan any book. Bookroom shows the time between keystrokes and whether the burst counts as a scan. If it says "treated as typing", click **Calibrate with one scan** and scan again. Bluetooth scanners are often a little slower than USB.
4. **Scan books.** Open *Scan books*, choose Owned or Wish list, pick the shelf you're working on, and scan. Use **Next shelf** and **Next section** as you move along the bookcase.

Tips:

- Some scanners have an *inventory* or *storage* mode that saves scans while you're away from the PC. Open *Scan books* and upload the stored scans; each code arrives like a fresh scan.
- Mass-market paperbacks sometimes carry a UPC on the cover instead of an ISBN. Bookroom asks for the ISBN printed inside the book (usually on the copyright page).
- The timing threshold (default 50 ms between keys) is under *Settings → Barcode scanner*. People type slower than about 60 ms per key, so a scan and typing are easy to tell apart.

## Bringing over the old Bookroom

The old `Bookroom.html` stored everything in your web browser. Open *Import & backup → Move from the old Bookroom* and use either method. Both bring over books, shelves and sections, including empty shelves.

1. **Backup file (easiest).** Open the old `Bookroom.html` in the browser you used before. Go to *Import & backup → Download backup*, then choose that file with **Restore a backup…** in the new app.
2. **Copy from the browser.** If the old app can't download a backup, open it, press **F12** and go to the **Console** tab. Paste the one-line command shown in the new app and press Enter. (Chrome or Edge may first ask you to type `allow pasting`.) Then paste the copied text into the box in the new app.

Restoring merges into the library and never deletes anything. Books are matched by ISBN, Goodreads id and title + author, so importing twice won't create duplicates. Goodreads exports (*My Books → Import and export → Export Library*) work the same way.

## Where your data lives

The database is `%APPDATA%\Bookroom\bookroom.db` (WAL mode). *Settings → Your data* shows the exact path and has a button to open the folder. Back up from *Import & backup → Save a backup…*. Uninstalling the app leaves your library in place.

## Project layout

```
src/shared/     pure, tested logic used by both processes
  isbn.ts         ISBN/EAN/UPC parsing, checksums, conversions, add-ons
  scanDetector.ts keyboard-wedge burst detector (timing-based)
  records.ts      merge/dedupe rules, shelf placement, Goodreads + backup parsers
  recommend.ts    offline suggestions; starter.ts holds the checklist data
  api.ts          typed IPC contract (window.bookroom)
src/main/       Electron main process
  db.ts           node:sqlite storage, migrations, undo tokens, shelf ordering
  lookup.ts       Open Library + Google Books, caching, throttling, offline
  index.ts        window, security, IPC, bookroom-cover:// image cache
src/preload/    contextBridge exposing only the typed API
src/renderer/   React UI (pages/, components/, scanner/)
tests/          Vitest suites
scripts/        smoke test (Playwright) and icon generator
legacy/         the original single-file app, kept as the spec
```

Security:

- The renderer runs sandboxed with `contextIsolation`, no Node integration, and a strict Content-Security-Policy.
- IPC handlers only accept calls from the app's own page.
- External links open in the default browser.
- Every web permission (camera, microphone, notifications and so on) is denied.

## Known limitations

- Bookroom can't read the old app's browser storage directly; use one of the two migration methods above.
- Open Library and Google Books limit how many requests an app can make. Very fast batch scanning may briefly show "catalogs are busy"; those books retry by themselves.
- Covers come from Open Library or Google Books. Books without an online cover show a leather-bound placeholder with the author's initials.
