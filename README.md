# Bookroom

A personal library for the books on your shelves. Scan a book's barcode and Bookroom looks it up, files it on the shelf you're scanning, and remembers where it lives.

Bookroom is a Windows desktop app (Electron + React + TypeScript). Everything stays on your PC in one SQLite file. It replaces the old single-file `Bookroom.html`, which is kept in `legacy/` as the reference spec.

## Features

- **My collection, Wish list, All records**: search by title, author, ISBN, subject or shelf. Sort and filter, in a grid or list view.
- **Covers — a cover browser** (sidebar → *Covers*, or *Show as covers* on the Library, Shelves, Discover and author-checklist pages):
  - **Cover wall:** big covers in their real proportions with soft shadows. Choose S, M or L size (pinch or Ctrl+scroll also works) and show or hide titles. Only the covers on screen are drawn, so even large libraries scroll smoothly.
  - **On shelves:** covers stand on wooden shelves, grouped in your own section and shelf order.
  - **Carousel:** a big centred cover with its neighbours turned away in 3D. Swipe, use the arrow keys, or tap Previous / Next.
  - **Detail view:** tap any cover to see a big cover, reading status, rating, where it's shelved, store and Goodreads links, and "More by this author". Swipe or use the arrow keys to move to the next book.
  - **Filters:** owned, wish list, all, books missing from an author, or suggestions; plus shelf, author, reading status, subject, sort and search. Books you don't own appear faded with a dashed gold outline and a one-tap **Wish list** button.
  - **Covers download themselves:** Bookroom uses large Open Library covers, or high-zoom Google Books images, and rejects blank placeholder images. It saves a small and a large copy of each cover on this PC, so the wall works offline. A background job finds missing covers for the whole library, a few per second, shows its progress, and carries on where it stopped after a restart.
  - **Choose a different cover** (from other editions) or **Use my own photo** for any book. Books with no cover anywhere get a cloth-bound cover with the title and author stamped in gold, so the wall never has gaps.
- **Shelves & sections**: name rooms and bookcases, put shelves in bookcase order, and rename or remove them. A "No location yet" view lists owned books that aren't on a shelf. *Scan this shelf* starts scanning straight onto a shelf.
- **Touch-first batch scanning.**
  - The current shelf is sticky: every scan is filed there automatically, with no tapping per book.
  - Large buttons for **Next shelf**, **Previous shelf**, **Next section**, **New section** and **New shelf**. New sections and shelves are auto-named ("Section 3", "Shelf 4") so no on-screen keyboard is needed; rename them any time.
  - A tap-to-pick shelf grid and a count of books scanned on each shelf this session.
  - A large confirmation card with sound for each scan, a full-screen mode, and 48 px minimum touch targets.
  - No text field takes focus automatically, so the on-screen keyboard stays away.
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
- **Discover — based on your whole library**:
  - Suggestions use every book you have, however it was added (scanned, typed or imported).
  - Four groups: **Next in your series**, **More by authors in your library**, **Based on your library** (shared subjects) and, with a key, **Popular right now**.
  - Each suggestion has a one-line reason ("Because you have 12 books by Danielle Steel in your library.") and one-tap **Wish list**, **I own it** and **Not for me** buttons.
  - Suggestions refresh in the background once a day, when you finish a scan session, and on demand.
- **Author checklists**: for any author, see every book they've written marked owned, on your wish list, or still to get. Your Danielle Steel photographed checklist is built in.
- **Reading status**: not read yet, reading now or read (separate from owned / wish list), plus favourites ♥, date finished and star ratings. Goodreads imports fill these in.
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
npm test             # Vitest: ISBN, scan detection, shelf navigation, importers, merge rules, SQLite,
                     #   lookups, recommendation matching/ranking, series parsing, legacy integrations
npm run smoke        # builds, then drives the real app with Playwright (39 end-to-end checks,
                     #   including 48 px touch-target and no-auto-keyboard checks on the Scan screen)
SMOKE_EXE=release/win-unpacked/Bookroom.exe node scripts/smoke.mjs   # same, against the packaged build
```

The smoke test uses a throwaway data folder (`BOOKROOM_USER_DATA`), canned lookups (`BOOKROOM_LOOKUP_FIXTURES`) and offline mode (`BOOKROOM_OFFLINE=1`), so it never touches your library or the network. Set `SMOKE_SHOTS=<folder>` to keep its screenshots.

`node scripts/cover-showcase.mjs <folder>` (after `npm run build`, needs the internet) seeds a 260-book library from Open Library and screenshots the cover wall, shelf mode, carousel and viewer.

`npm run icons` regenerates `build/icon.png` from the lion crest.

## Setting up the barcode scanner

Most handheld scanners act like a keyboard: they type the digits very quickly, then press Enter. Bookroom listens on every screen. You don't need to click into a box first, and a scan made while a search box has focus won't leave digits in it.

1. **Connect it.**
   - **Wireless with a USB receiver (2.4 GHz):** plug the small receiver into the PC. It works straight away, with no pairing. This is the usual kind and the steadiest.
   - **Corded USB:** plug it in.
   - **Bluetooth:** pair it in *Windows Settings → Bluetooth & devices → Add device*. Pick the scanner's keyboard (HID) mode, not "serial" or "SPP": in SPP mode nothing reaches Bookroom.
2. **Check the scanner's settings.** Scanners are set up by scanning special barcodes printed in their manual (often headed "Interface", "Keyboard" or "Suffix"):
   - **USB HID / keyboard mode.** This is normally the default.
   - **Keyboard language: US**, or the same as your Windows keyboard, so digits come through correctly.
   - **Suffix / terminator: Enter (CR).** Tab or no suffix also work; pick the matching option in *Settings → Barcode scanner*.
   - Scan each setup barcode once with the scanner in your hand, not into Bookroom.
3. **Test it once.** The first time you open *Scan books*, Bookroom suggests this. Open *Settings → Test your scanner* and scan any book. Bookroom shows the time between keystrokes and whether the burst counts as a scan. If it says "treated as typing", click **Calibrate with one scan** and scan again.
4. **Scan books.** Open *Scan books* and choose **I own these** or **Wish list** (this applies to the whole session). Tap the shelf you're starting on, then just scan; every book is filed on that shelf.
   - Tap **Next shelf** as you move down the bookcase; it follows your own shelf order.
   - At the last shelf it asks whether to add a shelf, start a new section, or go back to the first shelf.
   - **New section** starts "Section N · Shelf 1" straight away. Rename it later if you like.
   - Tap **Done scanning** at the end; your suggestions refresh in the background.
   - **Full screen** works well on a touchscreen.

What Bookroom tolerates, so scans aren't lost:

- **Uneven timing:** a wireless or busy PC may pause briefly in the middle of a scan. Up to two short pauses are allowed when the barcode's check digit is valid.
- **A missing Enter:** if the scanner sends the digits but not the Enter, a valid barcode is still accepted after half a second of quiet. If the Enter arrives late, Bookroom ignores it.
- **Stored scans:** scanners with an inventory or storage mode can send many saved codes at once after reconnecting; each becomes its own book, even if they run together without Enters.
- **Typing is never a scan:** only bursts faster than a person can type, with a valid check digit, are treated as scans, so typing an ISBN into the search box stays a search.
- **Near misses:** if something looks like a scan that didn't quite qualify, the Scan screen offers to test and calibrate.

Other tips:

- Mass-market paperbacks sometimes carry a UPC on the cover instead of an ISBN. Bookroom asks for the ISBN printed inside the book (usually on the copyright page).
- The timing limit (default 50 ms between keys) is under *Settings → Barcode scanner*. People type slower than about 60 ms per key.

## Recommendations and data sources

Suggestions are based only on what's in your library.
- **What counts:** owned books count fully, wish-list books count a little, and star ratings, favourites and finished books add weight.
- **What lowers a suggestion:** books rated 1–2★ and anything you mark "Not for me" steer suggestions away from similar books.

Each source is a small plug-in (`RecommendationSource` in `src/main/recs/sources.ts`) that only gathers candidate books. Ranking and the reasons are worked out centrally in `src/shared/recs.ts`, so every source is judged the same way. Before ranking, suggestions are checked against your library and hidden list by ISBN, Open Library work ID and normalised title + author, so other editions, large-print copies, box sets and foreign-language translations of books you already have are dropped. Each source can be switched on or off in *Settings → Recommendations*.

| Source | Key needed | What it adds | Politeness |
|---|---|---|---|
| Open Library author search | no | The books of up to 25 of your top authors, sorted by number of editions; English editions only | 1 request/s, cached 7 days |
| Google Books | no | Fallback for authors Open Library doesn't know | cached 7 days |
| Open Library subjects | no | Well-known books on your library's top subjects | 1 request/s, cached 7 days |
| Wikidata (SPARQL) | no | Series and volume numbers, giving "next in series" and "missing from your series" | 1 request every 1.5 s, cached 14 days |
| Bookroom reading list | no | The bundled editorial picks and Danielle Steel checklist; works offline | — |
| New York Times Books API | free key | This week's bestseller lists | 1 request every 12.5 s (NYT allows 5/min), cached 1 day |
| Claude (`claude-sonnet-5-5`) | Anthropic key | Re-orders the top 40 and writes each reason; uses the official `@anthropic-ai/sdk` with server-side refusal fallback | about a few cents per refresh; falls back silently to the built-in ranking |

How refreshes behave:
- Every response is cached in SQLite.
- When a site asks Bookroom to slow down (HTTP 429), Bookroom waits as long as the site says.
- When you're offline, the last saved suggestions are shown and ranked against your current library, so books you've just added disappear at once.

What I left out, and why:
- **Hardcover.app:** I couldn't confirm its GraphQL schema or terms from here. It can be added later as one more source file.
- **ISBNdb:** paid only.
- **Goodreads:** no longer has a public API, and scraping it breaks its terms.

The old app's links and data are all kept: Open Library lookups and covers, Goodreads links and CSV import, Amazon, Barnes & Noble and Walmart links, publisher and author pages, and the Danielle Steel checklist. External links always open in your default browser.

### Optional API keys

Both are optional and their sources are off by default; Bookroom works fully without them. Saving a key switches that source on, and removing it switches it off; you can also toggle it yourself. Enter them in *Settings → Recommendations*:

- **NYT Books API:** free from <https://developer.nytimes.com/get-started>.
- **Anthropic:** from <https://console.anthropic.com/>. This bills your Anthropic account.

Keys are encrypted with Windows' secure storage (Electron `safeStorage`) before they're saved in the database. They're never shown again, never sent to the app's window, and never stored in git.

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
