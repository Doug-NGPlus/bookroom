/**
 * Visual check of the cover browser on a library of 200+ real books.
 * Needs the internet (seed data and covers come from Open Library).
 *
 *   npm run build && node scripts/cover-showcase.mjs <screenshot-folder>
 */
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const shots = process.argv[2] || join(tmpdir(), 'bookroom-covers')
mkdirSync(shots, { recursive: true })

const AUTHORS = ['Danielle Steel', 'Kristin Hannah', 'Jojo Moyes', 'Lisa See', 'Fiona Davis', 'Lisa Wingate', 'Diana Gabaldon', 'Agatha Christie', 'Maeve Binchy', 'Jane Austen', 'Rosamunde Pilcher', 'Elin Hilderbrand']
const SHELVES = [
  ['Living room', 'Top shelf'],
  ['Living room', 'Middle shelf'],
  ['Living room', 'Bottom shelf'],
  ['Bedroom', 'Shelf 1'],
  ['Bedroom', 'Shelf 2'],
  ['Hallway', 'Bookcase']
]

async function seedBooks() {
  const books = []
  for (const author of AUTHORS) {
    const q = new URLSearchParams({ author, sort: 'editions', limit: '24', fields: 'key,title,author_name,cover_i,first_publish_year,subject,language' })
    let data = { docs: [] }
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const r = await fetch(`https://openlibrary.org/search.json?${q}`, { headers: { 'User-Agent': 'Bookroom/2.0 (personal library desktop app)' } })
        data = await r.json()
        break
      } catch {
        await new Promise((res) => setTimeout(res, 3000 * attempt))
      }
    }
    for (const d of data.docs ?? []) {
      if (!d.title || (d.language && !d.language.includes('eng'))) continue
      books.push({ title: d.title, author: (d.author_name ?? [author])[0], coverId: d.cover_i, workKey: d.key, year: d.first_publish_year, subjects: (d.subject ?? []).slice(0, 6) })
    }
    await new Promise((res) => setTimeout(res, 1100))
  }
  // A few books with no cover anywhere, to show the generated covers.
  for (let i = 1; i <= 8; i++) books.push({ title: `Family Recipes, Volume ${i}`, author: 'Bookroom Household' })
  const seen = new Set()
  return books
    .filter((b) => {
      const k = `${b.title.toLowerCase()}|${b.author.toLowerCase()}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .map((b, i) => {
      const shelf = SHELVES[i % SHELVES.length]
      const owned = i % 7 !== 3
      return {
        ...b,
        status: owned ? 'owned' : 'wishlist',
        locations: owned ? [{ section: shelf[0], shelf: shelf[1] }] : undefined,
        rating: i % 5 === 0 ? 5 : i % 4 === 0 ? 4 : 0,
        favorite: i % 11 === 0,
        readStatus: i % 3 === 0 ? 'read' : i % 10 === 1 ? 'reading' : 'unread'
      }
    })
}

const env = { ...process.env, BOOKROOM_USER_DATA: mkdtempSync(join(tmpdir(), 'br-covers-')) }
delete env.ELECTRON_RUN_AS_NODE
delete env.ELECTRON_RENDERER_URL

console.log('Fetching seed books from Open Library…')
const seed = await seedBooks()
console.log(`Seeding ${seed.length} books`)

const app = await electron.launch({ args: [root], cwd: root, env })
const page = await app.firstWindow()
await page.setViewportSize?.({ width: 1440, height: 920 })
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
const nav = (label) => page.getByRole('navigation').getByRole('button', { name: label }).click()
try {
  await page.getByRole('heading', { name: 'My collection' }).waitFor({ timeout: 20000 })
  await page.evaluate(async (books) => window.bookroom.library.commit(books), seed)
  await page.evaluate(() => window.bookroom.covers.findMissing())
  const started = Date.now()
  for (;;) {
    const s = await page.evaluate(() => window.bookroom.covers.status())
    process.stdout.write(`\r  covers: ${s.done}/${s.total} checked, ${s.found} saved   `)
    if (!s.running && Date.now() - started > 4000) break
    if (Date.now() - started > 8 * 60_000) break
    await page.waitForTimeout(2000)
  }
  console.log('')
  await page.evaluate(() => location.reload())
  await page.getByRole('heading', { name: 'My collection' }).waitFor()

  await nav('Covers')
  await page.locator('.covertile').first().waitFor()
  await page.waitForTimeout(1500)
  await shot('01-cover-wall-medium')
  const counts = await page.evaluate(() => ({
    tiles: document.querySelectorAll('.covertile').length,
    total: Number(document.querySelector('.section-title .count')?.textContent),
    images: document.querySelectorAll('.covertile img').length
  }))
  console.log(`Wall renders ${counts.tiles} of ${counts.total} tiles (virtualized), ${counts.images} with real covers on screen`)

  // Scroll smoothness: time a sweep through the whole wall.
  const scrollMs = await page.evaluate(async () => {
    const main = document.querySelector('.main')
    const frames = []
    let last = performance.now()
    for (let y = 0; y < main.scrollHeight; y += 300) {
      main.scrollTop = y
      await new Promise((r) => requestAnimationFrame(r))
      const now = performance.now()
      frames.push(now - last)
      last = now
    }
    main.scrollTop = 0
    frames.sort((a, b) => a - b)
    return { frames: frames.length, median: frames[Math.floor(frames.length / 2)], p95: frames[Math.floor(frames.length * 0.95)] }
  })
  console.log(`Scroll sweep: ${scrollMs.frames} steps, median ${scrollMs.median.toFixed(1)} ms/frame, p95 ${scrollMs.p95.toFixed(1)} ms`)

  await page.getByRole('radio', { name: 'Large covers' }).click()
  await page.waitForTimeout(1200)
  await shot('02-cover-wall-large')
  await page.getByRole('radio', { name: 'Medium covers' }).click()

  await page.getByRole('radio', { name: 'On shelves' }).click()
  await page.locator('.woodshelf').first().waitFor()
  await page.waitForTimeout(1500)
  await shot('03-shelf-mode')

  await page.getByRole('radio', { name: 'Carousel' }).click()
  await page.locator('.carousel-item.focused').waitFor()
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(900)
  await shot('04-carousel')

  await page.getByRole('button', { name: 'Open this book' }).click()
  await page.locator('.viewer').waitFor()
  await page.waitForTimeout(800)
  await shot('05-cover-viewer')
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(600)
  await shot('06-cover-viewer-next')
  await page.keyboard.press('Escape')

  await page.getByRole('radio', { name: 'Cover wall' }).click()
  await page.locator('.covers-filters label', { hasText: 'Show' }).locator('select').selectOption('missing')
  await page.locator('.covers-filters > label').nth(2).locator('select').selectOption('Danielle Steel')
  await page.locator('.covertile.not-owned').first().waitFor({ timeout: 30000 })
  await page.waitForTimeout(1500)
  await shot('07-missing-from-author')
  console.log('Screenshots saved to', shots)
} catch (error) {
  console.error('Showcase failed:', error.message.split('\n')[0])
  await shot('99-failure').catch(() => {})
  process.exitCode = 1
} finally {
  await app.close()
}
