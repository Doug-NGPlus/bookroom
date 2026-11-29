/**
 * three.js gilded lion medal. Loaded lazily by <GildedCrest3D> so three.js is
 * only downloaded/parsed where the crest is shown.
 *
 * Technique: the public-domain heraldic lion SVG is rasterised to a height map
 * (blurred silhouette = dome, outline strokes = engraved grooves), turned into
 * a normal map + roughness map, and applied to a flat face. That gives a convincing
 * struck-medal relief from a handful of triangles. A raised rim, bead ring and
 * an environment map supply the gold.
 *
 * Budget: ~2.5k triangles, one 512² texture set, ≤30 fps, pixel ratio ≤1.5,
 * paused when off-screen or the window is hidden. Without motion it renders
 * exactly one frame and stops.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { DECOR_ART } from './sprite'

export interface CrestOptions {
  size: number
  animate: boolean
  onReady(): void
  onLost(): void
}

const TEX = 512

function svgImage(svg: string, fill: Record<string, string>): Promise<HTMLImageElement> {
  const vb = /viewBox="([^"]+)"/.exec(svg)?.[1].split(/[\s,]+/).map(Number) ?? [0, 0, 100, 100]
  let s = svg.replace('<svg ', `<svg width="${vb[2]}" height="${vb[3]}" `)
  for (const [from, to] of Object.entries(fill)) s = s.split(from).join(to)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('lion image failed to load'))
    // data: URL keeps the canvas untainted under file:// (packaged Electron).
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`
  })
}

async function buildMaps() {
  const silhouette = await svgImage(DECOR_ART['lion-rampant-mono'], { currentColor: '#ffffff' })
  const lines = await svgImage(DECOR_ART['lion-rampant-engrave'], { currentColor: '#000000', 'var(--decor-ground,#6e1a1f)': '#ffffff' })
  const c = document.createElement('canvas')
  c.width = c.height = TEX
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, TEX, TEX)
  const h = TEX * 0.7
  const w = (h * silhouette.width) / silhouette.height
  const x = (TEX - w) / 2
  const y = (TEX - h) / 2
  // soft dome + crisp plateau
  ctx.filter = 'blur(7px)'
  ctx.globalAlpha = 0.7
  ctx.drawImage(silhouette, x, y, w, h)
  ctx.filter = 'blur(1.5px)'
  ctx.globalAlpha = 0.45
  ctx.drawImage(silhouette, x, y, w, h)
  // engraved detail grooves
  ctx.globalAlpha = 0.55
  ctx.globalCompositeOperation = 'multiply'
  ctx.filter = 'blur(0.8px)'
  ctx.drawImage(lines, x, y, w, h)
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.globalAlpha = 1

  const height = ctx.getImageData(0, 0, TEX, TEX).data
  const H = (i: number, j: number) => height[((Math.min(TEX - 1, Math.max(0, j)) * TEX + Math.min(TEX - 1, Math.max(0, i))) << 2)] / 255

  const mk = () => {
    const cv = document.createElement('canvas')
    cv.width = cv.height = TEX
    const cx = cv.getContext('2d')!
    return { cv, cx, img: cx.createImageData(TEX, TEX) }
  }
  const normal = mk()
  const rough = mk()
  const color = mk()
  const strength = 5.5
  for (let j = 0; j < TEX; j++) {
    for (let i = 0; i < TEX; i++) {
      const dx = (H(i + 1, j - 1) + 2 * H(i + 1, j) + H(i + 1, j + 1) - H(i - 1, j - 1) - 2 * H(i - 1, j) - H(i - 1, j + 1)) * strength
      const dy = (H(i - 1, j + 1) + 2 * H(i, j + 1) + H(i + 1, j + 1) - H(i - 1, j - 1) - 2 * H(i, j - 1) - H(i + 1, j - 1)) * strength
      const len = Math.hypot(dx, dy, 1)
      const k = (j * TEX + i) << 2
      normal.img.data[k] = ((-dx / len) * 0.5 + 0.5) * 255
      normal.img.data[k + 1] = ((dy / len) * 0.5 + 0.5) * 255
      normal.img.data[k + 2] = ((1 / len) * 0.5 + 0.5) * 255
      normal.img.data[k + 3] = 255
      const hv = H(i, j)
      // polished relief, satin field
      const r = 0.62 - hv * 0.42
      rough.img.data[k] = rough.img.data[k + 1] = rough.img.data[k + 2] = r * 255
      rough.img.data[k + 3] = 255
      // brighter gold on the raised lion, deeper gold in the field
      color.img.data[k] = 168 + hv * 70
      color.img.data[k + 1] = 120 + hv * 66
      color.img.data[k + 2] = 48 + hv * 40
      color.img.data[k + 3] = 255
    }
  }
  for (const m of [normal, rough, color]) m.cx.putImageData(m.img, 0, 0)
  return { normal: normal.cv, rough: rough.cv, color: color.cv }
}

/** Mounts the crest into `host`. Returns a disposer. Throws if WebGL is unavailable. */
export async function mountCrest(host: HTMLElement, opts: CrestOptions): Promise<() => void> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  if (!renderer.getContext()) throw new Error('no webgl')
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  renderer.setSize(opts.size, opts.size)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.92
  renderer.domElement.className = 'decor-crest3d-canvas'
  renderer.domElement.setAttribute('aria-hidden', 'true')

  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environment = env
  pmrem.dispose()

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20)
  camera.position.set(0, 0, 4.55)

  const maps = await buildMaps()
  const tex = (cv: HTMLCanvasElement, srgb = false) => {
    const t = new THREE.CanvasTexture(cv)
    if (srgb) t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 4
    return t
  }
  const colorTex = tex(maps.color, true)
  const normalTex = tex(maps.normal)
  const roughTex = tex(maps.rough)

  const gold = new THREE.MeshStandardMaterial({ color: 0xd4a548, metalness: 1, roughness: 0.32 })
  const darkGold = new THREE.MeshStandardMaterial({ color: 0xa87a30, metalness: 1, roughness: 0.45 })
  const faceMat = new THREE.MeshStandardMaterial({
    map: colorTex,
    normalMap: normalTex,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: roughTex,
    roughness: 1,
    metalness: 1
  })

  const medal = new THREE.Group()
  const geoms: THREE.BufferGeometry[] = []
  const add = (g: THREE.BufferGeometry, m: THREE.Material, fn?: (o: THREE.Mesh) => void) => {
    geoms.push(g)
    const o = new THREE.Mesh(g, m)
    fn?.(o)
    medal.add(o)
    return o
  }
  add(new THREE.CylinderGeometry(1, 1, 0.12, 96, 1), darkGold, (o) => (o.rotation.x = Math.PI / 2))
  add(new THREE.CircleGeometry(0.8, 96), faceMat, (o) => (o.position.z = 0.061))
  add(new THREE.TorusGeometry(0.935, 0.058, 20, 128), gold, (o) => (o.position.z = 0.06))
  add(new THREE.TorusGeometry(0.805, 0.016, 12, 128), gold, (o) => (o.position.z = 0.064))
  const beadGeo = new THREE.SphereGeometry(0.024, 12, 8)
  geoms.push(beadGeo)
  const beads = new THREE.InstancedMesh(beadGeo, gold, 56)
  const mtx = new THREE.Matrix4()
  for (let i = 0; i < 56; i++) {
    const a = (i / 56) * Math.PI * 2
    mtx.makeTranslation(Math.cos(a) * 0.86, Math.sin(a) * 0.86, 0.066)
    beads.setMatrixAt(i, mtx)
  }
  medal.add(beads)
  scene.add(medal)

  const key = new THREE.DirectionalLight(0xfff0d0, 1.7)
  scene.add(key)
  const fill = new THREE.DirectionalLight(0xffe2b0, 0.35)
  fill.position.set(-2, -1, 3)
  scene.add(fill)

  host.appendChild(renderer.domElement)

  const pose = (t: number) => {
    // A slow sway (≈16 s) and a glint that drifts across (≈20 s). Small angles only.
    const sway = opts.animate ? Math.sin((t / 16000) * Math.PI * 2) * 0.26 : -0.2
    const tilt = opts.animate ? Math.sin((t / 23000) * Math.PI * 2) * 0.05 : 0.05
    medal.rotation.set(tilt, sway, 0)
    const la = opts.animate ? (t / 20000) * Math.PI * 2 : 2.3
    key.position.set(Math.cos(la) * 2.2, 1.6 + Math.sin(la) * 0.8, 3)
  }

  let raf = 0
  let visible = true
  let last = 0
  const frame = (now: number) => {
    raf = 0
    if (!visible || document.hidden) return
    if (now - last >= 33) {
      last = now
      pose(now)
      renderer.render(scene, camera)
    }
    raf = requestAnimationFrame(frame)
  }
  const kick = () => {
    if (opts.animate && !raf && visible && !document.hidden) raf = requestAnimationFrame(frame)
  }

  pose(0)
  renderer.render(scene, camera)
  opts.onReady()

  const io = new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting)
    kick()
  })
  io.observe(host)
  document.addEventListener('visibilitychange', kick)
  const lost = (e: Event) => {
    e.preventDefault()
    opts.onLost()
  }
  renderer.domElement.addEventListener('webglcontextlost', lost)
  kick()

  return () => {
    if (raf) cancelAnimationFrame(raf)
    io.disconnect()
    document.removeEventListener('visibilitychange', kick)
    renderer.domElement.removeEventListener('webglcontextlost', lost)
    for (const g of geoms) g.dispose()
    for (const m of [gold, darkGold, faceMat]) m.dispose()
    for (const t of [colorTex, normalTex, roughTex, env]) t.dispose()
    beads.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
  }
}
