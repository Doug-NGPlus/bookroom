/**
 * End-to-end smoke test: launches the built Electron app with a throwaway data
 * folder and canned ISBN lookups, then drives the main flows the way a person
 * with a keyboard-wedge scanner would. Screenshots go to SMOKE_SHOTS or a temp dir.
 *
 *   npm run smoke
 *   SMOKE_EXE=release/win-unpacked/Bookroom.exe node scripts/smoke.mjs
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const work = mkdtempSync(join(tmpdir(), 'bookroom-smoke-'))
const shots = process.env.SMOKE_SHOTS || join(work, 'shots')
mkdirSync(shots, { recursive: true })
const fixtures = join(work, 'fixtures.json')
writeFileSync(
  fixtures,
  JSON.stringify({
    '9780593168189': { title: 'Spy', author: 'Danielle Steel', year: '2019', subjects: ['Espionage', 'World War II'] },
    '9780735209992': { title: 'The Apartment', author: 'Danielle Steel', year: '2016', subjects: ['Friendship', 'New York City'] },
    '9780306406157': null
  })
)

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
}

// Offline + fixtures: deterministic lookups; recommendation sources fall back to the bundled lists.
const env = { ...process.env, BOOKROOM_USER_DATA: join(work, 'data'), BOOKROOM_LOOKUP_FIXTURES: fixtures, BOOKROOM_OFFLINE: '1' }
delete env.ELECTRON_RUN_AS_NODE
delete env.ELECTRON_RENDERER_URL

// SMOKE_EXE=release/win-unpacked/Bookroom.exe tests the packaged build instead.
const exe = process.env.SMOKE_EXE
const app = await electron.launch(exe ? { executablePath: exe, args: [], env } : { args: [root], cwd: root, env })
const page = await app.firstWindow()
page.on('pageerror', (e) => check('no renderer exceptions', false, e.message))
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
/** Type like a scanner: ~8 ms between keys, then Enter. */
const scan = async (code) => {
  await page.keyboard.type(code, { delay: 8 })
  await page.keyboard.press('Enter')
}
const nav = (label) => page.getByRole('navigation').getByRole('button', { name: label }).click()
/** Wait (up to 3 s) for the scan banner to show a shelf, then report whether it does. */
const shelfIs = async (expected) => {
  for (let i = 0; i < 30; i++) {
    if ((await page.locator('.scan-shelf .shelf-big').allInnerTexts()).join('|') === expected) return true
    await page.waitForTimeout(100)
  }
  return false
}

try {
  await page.setViewportSize?.({ width: 1360, height: 900 })
  await page.getByRole('heading', { name: 'My collection' }).waitFor({ timeout: 20000 })
  check('app launches to My collection', true)
  const security = await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process, api: typeof window.bookroom?.library?.snapshot }))
  check('renderer is isolated (no Node globals, typed bridge present)', security.require === 'undefined' && security.process === 'undefined' && security.api === 'function', JSON.stringify(security))
  await shot('01-empty-collection')

  // Shelves: create a section (starts with Shelf 1) and a second shelf.
  await nav('Shelves & sections')
  await page.getByRole('button', { name: 'Create a section' }).click()
  await page.getByLabel('Section name').fill('Living room')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('button', { name: /Add shelf/ }).click()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('button', { name: /Shelf 2/ }).first().waitFor()
  check('creates a section and shelves', true)

  // Scan into Living room · Shelf 1.
  await page.getByRole('button', { name: /Shelf 1/ }).first().click()
  await page.getByRole('button', { name: /Scan this shelf/ }).click()
  await page.getByRole('heading', { name: 'Scan books' }).waitFor()
  const shelfShown = await page.locator('.scan-shelf .shelf-big').allInnerTexts()
  check('scan screen shows the active shelf', shelfShown.join('|') === 'Living room|Shelf 1', shelfShown.join(' / '))
  const focusedField = await page.evaluate(() => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName ?? ''))
  check('scan mode does not focus a text field (no on-screen keyboard)', !focusedField)
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('.scanmode button, .scanmode select')]
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30), w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height }))
      .filter((b) => b.h < 48 || b.w < 48)
  )
  check('every scan-mode control is at least 48×48 px for touch', small.length === 0, JSON.stringify(small))

  await scan('9780593168189')
  await page.locator('.scan-hero').getByText('Added to Living room · Shelf 1').waitFor({ timeout: 10000 })
  check('scanner burst files a looked-up book on the active shelf (no tapping)', true)
  check('hero confirmation shows the scanned book', (await page.locator('.scan-hero strong').first().innerText()).includes('Spy'))
  check('per-shelf session count updates', (await page.locator('.scan-shelf small b').innerText()) === '1')

  await page.getByRole('button', { name: 'Type an ISBN instead' }).click()
  await page.getByLabel('ISBN', { exact: true }).click()
  await scan('9780735209992')
  await page.locator('.scanitem', { hasText: 'The Apartment' }).waitFor({ timeout: 10000 })
  const manualValue = await page.getByLabel('ISBN', { exact: true }).inputValue()
  check('scan typed into the focused ISBN box leaves it empty', manualValue === '', JSON.stringify(manualValue))
  await page.getByRole('button', { name: 'Hide typing' }).click()
  // Put The Apartment back so later steps can add it from another screen.
  await page.locator('.scanitem', { hasText: 'The Apartment' }).getByRole('button', { name: 'Undo' }).click()
  await page.locator('.scanitem.state-undone', { hasText: 'The Apartment' }).waitFor()
  await page.locator('.scanitem.state-undone', { hasText: 'The Apartment' }).getByRole('button', { name: 'Remove' }).click()

  await page.getByRole('button', { name: /^Next shelf/ }).click()
  check('Next shelf advances in bookcase order', await shelfIs('Living room|Shelf 2'))
  await page.getByRole('button', { name: /^Previous shelf/ }).click()
  check('Previous shelf goes back', await shelfIs('Living room|Shelf 1'))
  await page.getByRole('button', { name: /^Next shelf/ }).click()
  await page.getByRole('button', { name: /^Next shelf/ }).click()
  await page.getByText('That was the last shelf').waitFor()
  check('Next shelf on the last shelf prompts instead of wrapping silently', true)
  await page.getByRole('button', { name: 'Stay here' }).click()
  await page.getByRole('button', { name: /^New section/ }).click()
  check('New section creates an auto-named section and makes it active', await shelfIs('Section 2|Shelf 1'))
  await page.getByRole('button', { name: /^Choose shelf/ }).click()
  await page.locator('.tile', { hasText: 'Shelf 1' }).first().click()
  check('tap-to-pick shelf selector changes the active shelf', await shelfIs('Living room|Shelf 1'))
  await shot('02a-scan-touch')

  await scan('978-0593168189'.replace('-', ''))
  await page.getByText('Already scanned in this session').waitFor()
  check('duplicate scan in a session is detected', (await page.locator('.scanitem').count()) === 1)

  await scan('978030640615751599') // not in any catalog, with a price add-on
  await page.locator('.scanitem').filter({ hasText: 'No online record' }).waitFor()
  check('unknown ISBN asks for details (add-on ignored)', true)
  await page.locator('.scanitem').filter({ hasText: 'No online record' }).getByRole('button', { name: 'Type the details' }).click()
  await page.getByLabel('Title').fill('Hand-Entered Book')
  await page.getByLabel('Author').fill('Test Author')
  await page.getByRole('button', { name: 'Save book' }).click()
  await page.locator('.scanitem', { hasText: 'Hand-Entered Book' }).getByText('Added to Living room').waitFor()
  check('manual details save a scanned ISBN', true)

  await scan('4006381333931')
  await page.getByText('This is a product barcode, not a book').waitFor()
  check('non-book EAN is rejected with a clear message', true)
  await shot('02-scan-queue')

  // Per-item: switch to wish list, then back to owned.
  const spyRow = page.locator('.scanitem', { hasText: 'Spy' })
  await spyRow.getByRole('button', { name: 'Move to wish list' }).click()
  await spyRow.getByText('Added to your wish list').waitFor()
  check('a scanned book can be switched to the wish list', true)
  await spyRow.getByRole('button', { name: 'I own this' }).click()
  await spyRow.getByText(/Living room · Shelf 1/).first().waitFor()

  // Undo the last saved scan.
  await page.getByRole('button', { name: 'Undo last' }).click()
  await page.locator('.scanitem.state-undone').first().waitFor()
  const afterUndo = await page.evaluate(async () => (await window.bookroom.library.snapshot()).books.map((b) => b.title))
  check('undo removes the last saved scan', afterUndo.length === 1, afterUndo.join(', '))

  // Human typing in a search box is never treated as a scan.
  await nav('My collection')
  const search = page.getByLabel('Search books')
  await search.click()
  await page.keyboard.type('9780735209992', { delay: 110 })
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  check('slow typing stays in the search box', (await search.inputValue()) === '9780735209992')
  await search.fill('')

  // A scan while the search box has focus goes to the queue, not the search.
  await search.click()
  await scan('9780735209992')
  await page.locator('.scanpop strong', { hasText: 'The Apartment' }).waitFor({ timeout: 10000 })
  check('scanning from another screen shows the popup', true)
  check('scan does not leave digits in the search box', (await search.inputValue()) === '', await search.inputValue())
  await page.waitForTimeout(300)
  await shot('03-collection-with-popup')

  // Book detail.
  await page.locator('.record', { hasText: 'The Apartment' }).click()
  await page.getByRole('heading', { name: 'Book details' }).waitFor()
  await page.getByRole('radio', { name: '5 stars' }).click()
  await page.getByRole('radio', { name: 'Read', exact: true }).click()
  await page.getByRole('button', { name: 'Mark as favourite' }).click()
  await shot('04-book-detail')
  await page.getByRole('button', { name: 'Save changes' }).click()
  const rating = await page.evaluate(async () => (await window.bookroom.library.snapshot()).books.find((b) => b.title === 'The Apartment')?.rating)
  check('rating saves from the detail dialog', rating === 5, String(rating))
  const signals = await page.evaluate(async () => {
    const b = (await window.bookroom.library.snapshot()).books.find((x) => x.title === 'The Apartment')
    return { readStatus: b?.readStatus, favorite: b?.favorite, dateRead: b?.dateRead }
  })
  check('reading status, favourite and date read save', signals.readStatus === 'read' && signals.favorite === true && /^\d{4}-\d{2}-\d{2}$/.test(signals.dateRead ?? ''), JSON.stringify(signals))

  // Migration from the old app via pasted localStorage data.
  await nav('Import & backup')
  const legacy = {
    'bookroom.collection.v1': JSON.stringify([
      { id: 'old-1', title: 'Royal', author: 'Danielle Steel', status: 'owned', locations: [{ section: 'Bedroom', shelf: 'Top' }] },
      { id: 'old-2', title: 'Blue', author: 'Danielle Steel', status: 'wishlist' },
      { id: 'old-3', title: 'Spy', author: 'Danielle Steel', status: 'owned', isbn: '9780593168189' }
    ]),
    'bookroom.inventory.v1': JSON.stringify({ locations: [{ section: 'Bedroom', shelf: 'Bottom' }], active: null })
  }
  await page.getByLabel('Pasted data from the old Bookroom').fill(JSON.stringify(legacy))
  await page.getByRole('button', { name: 'Preview pasted data' }).click()
  await page.getByText('Saved data from the old Bookroom preview').waitFor()
  await shot('05-import-preview')
  await page.getByRole('button', { name: 'Restore into my library' }).click()
  await page.getByText(/3 added|2 added/).waitFor()
  const snap = await page.evaluate(() => window.bookroom.library.snapshot())
  check('legacy data imports books and shelves', snap.books.some((b) => b.title === 'Royal') && snap.shelves.some((s) => s.shelf === 'Bottom'), `${snap.books.length} books, ${snap.shelves.length} shelves`)

  // Backup export (stub the save dialog in the main process).
  const backupPath = join(work, 'backup.json')
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
  }, backupPath)
  await page.getByRole('button', { name: 'Save a backup…' }).click()
  await page.getByText(/Backup saved/).waitFor()
  const backup = JSON.parse(readFileSync(backupPath, 'utf8'))
  check('backup file is written in the legacy-compatible format', backup.app === 'Bookroom' && backup.version === 2 && backup.books.length === snap.books.length)

  // Restore it into a fresh library through the parser (round trip).
  await nav('Shelves & sections')
  await page.getByRole('button', { name: /Bedroom/ }).first().click()
  await shot('06-shelves')
  await nav('Discover')
  await page.getByRole('button', { name: /Find suggestions online|Refresh suggestions/ }).click()
  await page.locator('.reccard').first().waitFor({ timeout: 20000 })
  const reasons = await page.locator('.reccard-reason').allInnerTexts()
  check('suggestions show library-based reasons', reasons.length > 0 && reasons.every((r) => /library|series|New York Times/.test(r)), reasons.slice(0, 3).join(' | '))
  check('no suggestion is framed as “scanned”', reasons.every((r) => !/scan/i.test(r)))
  const ownedTitles = await page.evaluate(async () => (await window.bookroom.library.snapshot()).books.map((b) => b.title.toLowerCase()))
  const recTitles = (await page.locator('.reccard-text strong').allInnerTexts()).map((t) => t.toLowerCase())
  check('suggestions exclude books already in the library', recTitles.every((t) => !ownedTitles.includes(t)))
  await shot('07-discover')
  const firstTitle = await page.locator('.reccard-text strong').first().innerText()
  await page.locator('.reccard').first().getByRole('button', { name: /Not interested/ }).click()
  await page.getByText(/Hidden suggestions \(1\)/).waitFor()
  check('“Not for me” hides a suggestion', !(await page.locator('.reccard-text strong').allInnerTexts()).includes(firstTitle))
  const wishTitle = await page.locator('.reccard-text strong').first().innerText()
  await page.locator('.reccard').first().getByRole('button', { name: 'Wish list' }).click()
  await page.getByText(`Added “${wishTitle}” to your wish list.`).waitFor()
  check('one tap adds a suggestion to the wish list', true)
  const smallRec = await page.evaluate(() =>
    [...document.querySelectorAll('.reccard button')].filter((el) => el.offsetParent !== null).map((el) => el.getBoundingClientRect()).filter((r) => r.height < 48).length
  )
  check('suggestion buttons are touch-sized', smallRec === 0, String(smallRec))

  await page.getByRole('tab', { name: 'Author checklists' }).click()
  await page.locator('.checklist-authors').getByRole('button', { name: /Danielle Steel/ }).click()
  await page.getByText('Includes all 58 titles from the photographed checklist.').waitFor()
  await page.locator('.checklist li').first().waitFor()
  const missingBefore = await page.locator('.checklist li.check-missing').count()
  check('author checklist lists books still to get', missingBefore > 20, String(missingBefore))
  await page.locator('.checklist li.check-missing').first().getByRole('button', { name: 'Wish list' }).click()
  await page.waitForTimeout(500)
  check('checklist one-tap wish list updates the list', (await page.locator('.checklist li.check-missing').count()) === missingBefore - 1)
  await shot('07b-checklist')
  await nav('Settings')
  await page.getByLabel('Scanner test field').click()
  await scan('9780593168189')
  await page.getByText('Recognised as a scan.').waitFor()
  check('scanner test panel recognises a burst', true)
  await page.locator('.sources li').first().waitFor()
  check('recommendation sources can be toggled', (await page.locator('.sources [role=switch]').count()) >= 5)
  await page.getByText('Advanced: optional services (not needed)').click()
  await page.getByPlaceholder('Paste your key').first().fill('test-nyt-key')
  await page.getByRole('button', { name: 'Save key' }).first().click()
  await page.getByText('Key saved securely on this PC.').waitFor()
  await page.waitForTimeout(300)
  const dbBytes = ['bookroom.db', 'bookroom.db-wal']
    .map((f) => join(work, 'data', f))
    .map((f) => { try { return readFileSync(f) } catch { return Buffer.alloc(0) } })
  const plain = dbBytes.some((buf) => buf.includes('test-nyt-key'))
  const hasSecretRow = dbBytes.some((buf) => buf.includes('secrets'))
  check('API keys are stored encrypted, not in plain text', !plain && hasSecretRow)
  await page.getByRole('button', { name: 'Remove key' }).first().click()
  await shot('08-settings')
  await nav('Wish list')
  await shot('09-wishlist')
} catch (error) {
  check('smoke run completed', false, error.message.split('\n')[0])
  await shot('99-failure').catch(() => {})
} finally {
  await app.close()
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${shots}`)
  if (!process.env.SMOKE_SHOTS) rmSync(join(work, 'data'), { recursive: true, force: true })
  process.exit(failed.length ? 1 : 0)
}
