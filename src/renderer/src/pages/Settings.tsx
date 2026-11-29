import { useEffect, useRef, useState } from 'react'
import { parseBarcode } from '@shared/isbn'
import { ScanBurstDetector } from '@shared/scanDetector'
import { DEFAULT_SCANNER_SETTINGS, type AppInfo, type ScanSuffix } from '@shared/types'
import { Icon } from '../components/Icon'
import { api, errorMessage } from '../lib/api'
import { timeAgo, useRecs } from '../lib/useRecs'
import { playCue } from '../lib/sound'
import { useApp } from '../store'
import { TitleFlourish, VictorianCorners } from '../decor'

interface Analysis {
  code: string
  gaps: number[]
  maxGap: number
  avgGap: number
  suffix: ScanSuffix
  isScan: boolean
  parsed: ReturnType<typeof parseBarcode>
}

function recommendGap(maxGap: number): number {
  return Math.min(150, Math.max(25, Math.ceil(maxGap * 1.8 + 8)))
}

function ScannerTest() {
  const app = useApp()
  const s = app.scanner
  const [value, setValue] = useState('')
  const [keys, setKeys] = useState<{ key: string; gap: number | null }[]>([])
  const [result, setResult] = useState<Analysis | null>(null)
  const [calibrating, setCalibrating] = useState(false)
  const times = useRef<{ key: string; t: number }[]>([])
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const analyse = (suffix: ScanSuffix) => {
    const burst = times.current
    times.current = []
    if (!burst.length) return
    const gaps = burst.slice(1).map((k, i) => Math.round(k.t - burst[i].t))
    const code = burst.map((k) => k.key).join('')
    const maxGap = Math.max(0, ...gaps)
    const avgGap = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : 0
    const detector = new ScanBurstDetector({ ...s, suffix: s.suffix })
    for (const k of burst) detector.handleKey(k.key, k.t)
    const last = burst[burst.length - 1].t
    const decision = suffix === 'none' ? detector.flush(last + s.idleMs + 1) : detector.handleKey(suffix, last + 1)
    const analysis: Analysis = { code, gaps, maxGap, avgGap, suffix, isScan: Boolean(decision && decision.type === 'scan'), parsed: parseBarcode(code) }
    setResult(analysis)
    playCue(analysis.isScan && analysis.parsed.kind === 'isbn' ? 'saved' : analysis.isScan ? 'review' : 'invalid')
    if (analysis.isScan && analysis.parsed.kind === 'isbn' && !s.scannerTested) app.updateScanner({ scannerTested: true })
    if (calibrating && code.length >= 8 && maxGap < 200) {
      app.updateScanner({ maxGapMs: recommendGap(maxGap), suffix })
      setCalibrating(false)
      app.toast(`Calibrated: bursts up to ${recommendGap(maxGap)} ms between keys, suffix ${suffix === 'none' ? 'none' : suffix}.`)
    }
  }

  return (
    <section className="sheet" data-scan-ignore>
      <VictorianCorners />
      <h2>Test your scanner</h2>
      <p>Click the box and scan any book. Bookroom shows the timing of every keystroke and whether it would be treated as a scan.</p>
      <div className="actionrow">
        <input
          className="test-field"
          value={value}
          placeholder={calibrating ? 'Calibrating — scan a book now…' : 'Scan here to test'}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            const now = e.timeStamp
            if (e.key.length === 1) {
              const prev = times.current[times.current.length - 1]
              if (prev && now - prev.t > 400) times.current = []
              const gap = prev && now - prev.t <= 400 ? Math.round(now - prev.t) : null
              times.current.push({ key: e.key, t: now })
              setKeys((k) => (gap === null ? [{ key: e.key, gap }] : [...k, { key: e.key, gap }]).slice(-40))
              clearTimeout(idle.current)
              idle.current = setTimeout(() => {
                if (times.current.length >= 8) analyse('none')
              }, 300)
            } else if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault()
              clearTimeout(idle.current)
              analyse(e.key)
              setValue('')
            }
          }}
          aria-label="Scanner test field"
          autoComplete="off"
        />
        <button type="button" className={calibrating ? 'btn' : 'plain'} onClick={() => setCalibrating((c) => !c)}>
          {calibrating ? 'Cancel calibration' : 'Calibrate with one scan'}
        </button>
      </div>
      {keys.length > 0 && (
        <div className="keylog" aria-label="Keystroke timing">
          {keys.map((k, i) => (
            <span key={i} className={k.gap !== null && k.gap > s.maxGapMs ? 'slow' : ''} title={k.gap === null ? 'first key' : `${k.gap} ms after previous key`}>
              <b>{k.key}</b>
              <small>{k.gap === null ? '—' : `${k.gap}`}</small>
            </span>
          ))}
        </div>
      )}
      {result && (
        <div className={result.isScan ? 'msg' : 'msg error'} role="status">
          <p>
            <strong>{result.isScan ? 'Recognised as a scan.' : 'Treated as typing, not a scan.'}</strong> {result.code.length} characters · average {result.avgGap} ms · slowest{' '}
            {result.maxGap} ms between keys · ended with {result.suffix === 'none' ? 'no suffix key' : result.suffix}.
          </p>
          {!result.isScan && result.maxGap > s.maxGapMs && <p>The slowest gap is above your {s.maxGapMs} ms limit. Try “Calibrate with one scan”.</p>}
          {!result.isScan && result.suffix !== s.suffix && (
            <p>
              Your scanner sent {result.suffix === 'none' ? 'no suffix key' : result.suffix}, but the setting expects {s.suffix === 'none' ? 'none' : s.suffix}.
            </p>
          )}
          <p>
            Barcode check:{' '}
            {result.parsed.kind === 'isbn'
              ? `valid ISBN ${result.parsed.isbn13}${result.parsed.isbn10 ? ` (ISBN-10 ${result.parsed.isbn10})` : ''}${result.parsed.addOn ? ` · add-on ${result.parsed.addOn} ignored` : ''}.`
              : result.parsed.message}
          </p>
        </div>
      )}
    </section>
  )
}

const KEY_INFO = {
  nyt: { label: 'New York Times Books API key', help: 'Free from developer.nytimes.com — adds this week’s bestseller lists.', url: 'https://developer.nytimes.com/get-started' },
  anthropic: { label: 'Anthropic API key', help: 'From console.anthropic.com — lets Claude re-order the top picks and explain them. Uses your Anthropic account (a few cents per refresh).', url: 'https://console.anthropic.com/' }
} as const

function KeyField({ name, hasKey }: { name: 'nyt' | 'anthropic'; hasKey: boolean }) {
  const app = useApp()
  const [value, setValue] = useState('')
  const info = KEY_INFO[name]
  const save = async (next: string | null) => {
    try {
      await api.recs.setKey(name, next)
      setValue('')
      app.toast(next ? 'Key saved securely on this PC.' : 'Key removed.')
    } catch (error) {
      app.toast(errorMessage(error), { tone: 'error' })
    }
  }
  return (
    <div className="keyfield">
      <label className="field">
        {info.label}
        <span className="muted small">
          {info.help}{' '}
          <a href={info.url} target="_blank" rel="noopener noreferrer">
            Get a key
          </a>
        </span>
        <input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} placeholder={hasKey ? 'A key is saved — paste a new one to replace it' : 'Paste your key'} />
      </label>
      <div className="actionrow">
        <button type="button" className="btn touch" disabled={!value.trim()} onClick={() => void save(value)}>
          Save key
        </button>
        {hasKey && (
          <>
            <span className="badge ok">Key saved</span>
            <button type="button" className="plain touch" onClick={() => void save(null)}>
              Remove key
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function RecommendationSettings() {
  const app = useApp()
  const { state, reload } = useRecs(null)
  if (!state) return null
  return (
    <section className="sheet">
      <VictorianCorners />
      <h2>Recommendations</h2>
      <p className="muted">
        Suggestions are based on every book in your library — owned books count most, wish-list books a little, and your ratings, favourites and “not for me” choices steer them. They refresh daily and after you finish scanning. Last updated {timeAgo(state.updatedAt)}.
      </p>
      <ul className="sources">
        {state.sources.filter((s) => !s.requiresKey).map((s) => (
          <li key={s.id}>
            <button
              type="button"
              role="switch"
              aria-checked={s.enabled}
              className={s.enabled ? 'switch on' : 'switch'}
              onClick={() => void api.recs.setSourceEnabled(s.id, !s.enabled).then(reload)}
              aria-label={s.label}
            >
              <span />
            </button>
            <div>
              <strong>{s.label}</strong>
              <span className="muted small">{s.description}</span>
              <span className="small">
                {s.requiresKey && !s.hasKey
                  ? 'Needs a key (below) — off until then.'
                  : s.lastError
                    ? `Last try: ${s.lastError}`
                    : s.lastRun
                      ? `Found ${s.lastCount ?? 0} books ${timeAgo(s.lastRun)}.`
                      : 'Not run yet.'}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <details className="advanced">
        <summary>Advanced: optional services (not needed)</summary>
        <p className="muted small">
          Bookroom works fully without these. They stay off unless you add a key. Keys are encrypted with Windows’ secure storage and only ever sent to the service they belong to.
        </p>
        <ul className="sources">
          {state.sources.filter((s) => s.requiresKey).map((s) => (
            <li key={s.id}>
              <button
                type="button"
                role="switch"
                aria-checked={s.enabled}
                className={s.enabled ? 'switch on' : 'switch'}
                disabled={!s.hasKey}
                onClick={() => void api.recs.setSourceEnabled(s.id, !s.enabled).then(reload)}
                aria-label={s.label}
              >
                <span />
              </button>
              <div>
                <strong>{s.label}</strong>
                <span className="muted small">{s.description}</span>
              </div>
            </li>
          ))}
        </ul>
        <KeyField name="nyt" hasKey={state.sources.some((s) => s.requiresKey === 'nyt' && s.hasKey)} />
        <KeyField name="anthropic" hasKey={state.sources.some((s) => s.requiresKey === 'anthropic' && s.hasKey)} />
      </details>
      <div className="actionrow">
        <button type="button" className="plain touch" disabled={state.refreshing} onClick={() => void api.recs.refresh().then(reload)}>
          <Icon name="refresh" size={18} /> {state.refreshing ? 'Refreshing…' : 'Refresh suggestions now'}
        </button>
        <button type="button" className="minor" onClick={() => app.navigate('discover')}>
          See suggestions
        </button>
      </div>
    </section>
  )
}

export function SettingsPage() {
  const app = useApp()
  const s = app.scanner
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => void api.app.info().then(setInfo), [])

  return (
    <>
      <div className="section-title">
        <h1>Settings</h1>
        <TitleFlourish />
      </div>
      {!s.scannerTested && (
        <div className="msg start-here" role="status">
          <strong>Start here:</strong> click the <em>Test your scanner</em> box and scan any book. Bookroom checks the scanner and tunes itself to it.
        </div>
      )}
      <div className="two">
        <section className="sheet">
          <VictorianCorners />
          <h2>Barcode scanner</h2>
          <p className="muted">
            Bookroom works with any USB or Bluetooth scanner that types like a keyboard. It tells scans apart from typing by speed, so you can scan from any screen — even while a search box has focus.
          </p>
          <label className="check">
            <input type="checkbox" checked={s.enabled} onChange={(e) => app.updateScanner({ enabled: e.target.checked })} /> Listen for scans on every screen
          </label>
          <label className="check">
            <input type="checkbox" checked={s.sound} onChange={(e) => app.updateScanner({ sound: e.target.checked })} /> Play a sound after each scan
          </label>
          <div className="settings-grid">
            <label className="field">
              Key sent after each code
              <select value={s.suffix} onChange={(e) => app.updateScanner({ suffix: e.target.value as ScanSuffix })}>
                <option value="Enter">Enter (usual)</option>
                <option value="Tab">Tab</option>
                <option value="none">None</option>
              </select>
            </label>
            <label className="field">
              Fastest human typing <span className="muted small">max gap between scanner keys</span>
              <span className="range">
                <input type="range" min={15} max={150} step={5} value={s.maxGapMs} onChange={(e) => app.updateScanner({ maxGapMs: Number(e.target.value) })} />
                <output>{s.maxGapMs} ms</output>
              </span>
            </label>
            <label className="field">
              Shortest barcode
              <input type="number" min={6} max={20} value={s.minLength} onChange={(e) => app.updateScanner({ minLength: Math.max(6, Math.min(20, Number(e.target.value) || 8)) })} />
            </label>
            {s.suffix === 'none' && (
              <label className="field">
                End of scan after silence
                <span className="range">
                  <input type="range" min={50} max={400} step={10} value={s.idleMs} onChange={(e) => app.updateScanner({ idleMs: Number(e.target.value) })} />
                  <output>{s.idleMs} ms</output>
                </span>
              </label>
            )}
          </div>
          <button type="button" className="minor" onClick={() => app.updateScanner({ ...DEFAULT_SCANNER_SETTINGS, defaultStatus: s.defaultStatus })}>
            Restore defaults
          </button>
        </section>
        <ScannerTest />
      </div>

      <section className="sheet">
        <VictorianCorners />
        <h2>Setting up your scanner</h2>
        <ol className="steps">
          <li>Connect it by USB cable, its wireless dongle, or Bluetooth (pair it in Windows Settings → Bluetooth &amp; devices). Keyboard (“HID”) mode is the default on most scanners.</li>
          <li>
            Set the scanner’s keyboard language to <strong>US</strong> (or your Windows keyboard layout) and its suffix to <strong>Enter / CR</strong> — both are usually barcodes in the scanner’s manual.
          </li>
          <li>Scan into the test box above. If it says “treated as typing”, press “Calibrate with one scan”.</li>
          <li>
            Scanners with an <em>inventory/storage mode</em> can collect scans away from the PC; open the Scan screen and upload them — each stored code arrives like a fresh scan.
          </li>
        </ol>
      </section>

      <RecommendationSettings />

      <section className="sheet">
        <VictorianCorners />
        <h2>Your data</h2>
        <p className="muted">Everything stays on this PC in a single SQLite database. Back it up from Import &amp; backup.</p>
        {info && (
          <dl className="info">
            <dt>Database</dt>
            <dd>
              <code>{info.dbPath}</code>
            </dd>
            <dt>Version</dt>
            <dd>Bookroom {info.version}</dd>
            <dt>Library</dt>
            <dd>
              {app.books.length} records · {app.shelves.length} shelves
            </dd>
          </dl>
        )}
        <div className="actionrow">
          <button type="button" className="plain" onClick={() => void api.app.openDataFolder()}>
            <Icon name="folder" size={16} /> Open data folder
          </button>
          <button type="button" className="plain" onClick={() => app.navigate('transfer')}>
            Back up now
          </button>
        </div>
      </section>
    </>
  )
}
