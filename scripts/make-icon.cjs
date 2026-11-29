/**
 * Generates build/icon.svg and build/icon.png (512×512) — the lion crest on an
 * oxblood tile with a gold border. Rasterised by Electron, so no image tools are needed.
 *
 *   npm run icons
 */
const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const petals = Array.from({ length: 18 }, (_, i) => (i * 360) / 18)
  .map(
    (a) =>
      `<path transform="rotate(${a})" d="M0 -46 C 9 -40 11 -30 6 -20 L -6 -20 C -11 -30 -9 -40 0 -46 Z" fill="url(#m)" stroke="#6b4a14" stroke-width="1"/>`
  )
  .join('')

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs>
  <radialGradient id="bg" cx="50%" cy="35%" r="75%"><stop offset="0%" stop-color="#8a2e2f"/><stop offset="100%" stop-color="#3d0c10"/></radialGradient>
  <radialGradient id="m" cx="50%" cy="45%" r="55%"><stop offset="0%" stop-color="#f0d184"/><stop offset="70%" stop-color="#c08d33"/><stop offset="100%" stop-color="#8a6420"/></radialGradient>
  <radialGradient id="f" cx="50%" cy="40%" r="60%"><stop offset="0%" stop-color="#f6dfa0"/><stop offset="100%" stop-color="#d3a54b"/></radialGradient>
</defs>
<rect x="8" y="8" width="496" height="496" rx="96" fill="url(#bg)"/>
<rect x="26" y="26" width="460" height="460" rx="80" fill="none" stroke="#d9b765" stroke-width="6"/>
<rect x="40" y="40" width="432" height="432" rx="68" fill="none" stroke="#b8892f" stroke-width="2" stroke-dasharray="4 7"/>
<g transform="translate(256 256) scale(3.55) translate(-60 -60)">
  <g transform="translate(60 62)">${petals}<circle r="27" fill="#a8792a" stroke="#6b4a14" stroke-width="1"/></g>
  <circle cx="43" cy="40" r="7" fill="#d3a54b" stroke="#6b4a14" stroke-width="1.2"/>
  <circle cx="77" cy="40" r="7" fill="#d3a54b" stroke="#6b4a14" stroke-width="1.2"/>
  <circle cx="43" cy="40" r="3.2" fill="#8a5a1c"/><circle cx="77" cy="40" r="3.2" fill="#8a5a1c"/>
  <path d="M60 37 C 74 37 82 47 82 59 C 82 72 74 84 60 88 C 46 84 38 72 38 59 C 38 47 46 37 60 37 Z" fill="url(#f)" stroke="#6b4a14" stroke-width="1.3"/>
  <path d="M47 53 Q 53 49 58 53 M62 53 Q 67 49 73 53" fill="none" stroke="#6b4a14" stroke-width="1.6" stroke-linecap="round"/>
  <path d="M48 57 Q 53 54 57 57 Q 53 60 48 57 Z" fill="#3b2410"/><path d="M63 57 Q 67 54 72 57 Q 67 60 63 57 Z" fill="#3b2410"/>
  <path d="M53 68 Q 60 64 67 68 L 60 75 Z" fill="#5a3412" stroke="#3b2410" stroke-width="1" stroke-linejoin="round"/>
  <circle cx="54.5" cy="77" r="5.5" fill="#f3dca0" stroke="#a8792a" stroke-width="0.9"/>
  <circle cx="65.5" cy="77" r="5.5" fill="#f3dca0" stroke="#a8792a" stroke-width="0.9"/>
  <path d="M60 75 L 60 80 M55 83 Q 60 86 65 83" fill="none" stroke="#3b2410" stroke-width="1.3" stroke-linecap="round"/>
</g>
</svg>`

const out = join(__dirname, '..', 'build')
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'icon.svg'), svg)

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,' + encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`))
  await new Promise((r) => setTimeout(r, 400))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 })
  writeFileSync(join(out, 'icon.png'), image.resize({ width: 512, height: 512 }).toPNG())
  console.log('wrote build/icon.png and build/icon.svg')
  app.quit()
})
