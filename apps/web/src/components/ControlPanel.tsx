import { useEffect, useState, type DragEvent } from 'react'
import { api, PARIS, type Collection, type DemoState, type Persona } from '../api'
import { useI18n } from '../i18n'

const SPEEDS = [1, 2, 5, 10, 50, 100]
const MAX_STATIONS = 4

/**
 * Demo control panel (specs/v2): mode (recordings or upload), 1 to 4 stations, speed,
 * start / pause / resume / stop / delete. Calls onStarted with the new session id.
 */
/** "Enregistrements du 30/11/2026, 11:36 – 13:46" (Paris time), from the stations' files. */
function recordingSpan(prefix: string, c: Collection, locale: string) {
  const from = c.stations.flatMap((s) => (s.from ? [new Date(s.from).getTime()] : []))
  const to = c.stations.flatMap((s) => (s.to ? [new Date(s.to).getTime()] : []))
  if (!from.length || !to.length) return `${prefix} ${c.collection}`
  const opts = { timeZone: PARIS } as const
  const day = new Date(Math.min(...from)).toLocaleDateString(locale, opts)
  const hm = (ms: number) => new Date(ms).toLocaleTimeString(locale, { ...opts, hour: '2-digit', minute: '2-digit' })
  return `${prefix} ${day}, ${hm(Math.min(...from))} – ${hm(Math.max(...to))}`
}

export function ControlPanel(props: {
  demo: DemoState | null
  onStarted: (id: string) => void
  onChanged: () => void
}) {
  const { t, lang } = useI18n()
  const { demo, onStarted, onChanged } = props
  const [mode, setMode] = useState<'recordings' | 'upload' | 'live'>('recordings')
  const [liveStations, setLiveStations] = useState<{ name: string; label: string; streamUrl: string | null }[]>([])
  const [livePicked, setLivePicked] = useState<string[]>([])
  const [liveEnabled, setLiveEnabled] = useState(true)

  // The online deployment disables live radio (DISABLE_LIVE, V7).
  useEffect(() => {
    api.config().then((c) => setLiveEnabled(c.liveEnabled !== false), () => undefined)
  }, [])
  const [collections, setCollections] = useState<Collection[] | null>(null)
  const [collection, setCollection] = useState('')
  const [stations, setStations] = useState<string[]>([])
  const [speed, setSpeed] = useState(1)
  const [file, setFile] = useState<File | null>(null)
  const [uploadStation, setUploadStation] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [personas, setPersonas] = useState<Persona[]>([])
  const [personaId, setPersonaId] = useState('')

  // V9: the demo is seen from a fictional advertiser (the default persona first).
  useEffect(() => {
    api.personas().then((p) => {
      setPersonas(p)
      setPersonaId((id) => id || p[0]?.id || '')
    }, () => undefined)
  }, [])

  useEffect(() => {
    api.recordings().then(
      (c) => {
        setCollections(c)
        if (c[0]) {
          setCollection(c[0].collection)
          setStations(c[0].stations.slice(0, MAX_STATIONS).map((s) => s.station))
        }
      },
      (e: Error) => setError(e.message),
    )
  }, [])

  useEffect(() => {
    if (mode !== 'live' || liveStations.length) return
    api.stations().then((st) => {
      const withStream = st.filter((x) => x.streamUrl)
      setLiveStations(withStream)
      setLivePicked(withStream.slice(0, MAX_STATIONS).map((x) => x.name))
    }, (e: Error) => setError(e.message))
  }, [mode, liveStations.length])

  const current = collections?.find((c) => c.collection === collection)
  const active = demo?.session && ['processing', 'paused', 'pending'].includes(demo.session.status) ? demo.session : null

  const run = async (fn: () => Promise<unknown>) => {
    setError(null)
    setBusy(true)
    try {
      await fn()
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const toggle = (station: string) =>
    setStations((s) =>
      s.includes(station) ? s.filter((x) => x !== station) : s.length < MAX_STATIONS ? [...s, station] : s,
    )

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    const f = e.dataTransfer.files[0]
    if (f) setFile(f)
  }

  return (
    <section className="card">
      <h2>{t.control}</h2>

      {active && (
        <div className="stack running">
          <p className="muted">
            {t.running}: <strong>{active.sourceName}</strong> · {active.stations.map((s) => s.station.toUpperCase()).join(', ')}
          </p>
          <div className="row">
            {active.status === 'paused' ? (
              <button className="primary" disabled={busy} onClick={() => run(api.resume)}>
                {t.resume}
              </button>
            ) : (
              <button disabled={busy || active.mode !== 'recordings'} onClick={() => run(api.pause)}>
                {t.pause}
              </button>
            )}
            <button disabled={busy} onClick={() => run(api.stop)}>
              ■ {t.stopSession}
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm(t.deleteSessionConfirm)) void run(() => api.reset(active.id))
              }}
            >
              {t.deleteSession}
            </button>
          </div>
          {active.mode === 'recordings' && (
            <div className="speeds" role="group" aria-label={t.speed}>
              {SPEEDS.map((s) => (
                <button key={s} aria-pressed={active.speed === s} disabled={busy} onClick={() => run(() => api.speed(s))}>
                  ×{s}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {personas.length > 0 && (
        <label className="field persona-pick">
          <span>{t.youAre}</span>
          <select value={personaId} onChange={(e) => setPersonaId(e.target.value)}>
            {personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={mode === 'recordings'} onClick={() => setMode('recordings')}>
          {t.recordingsTab}
        </button>
        <button role="tab" aria-selected={mode === 'upload'} onClick={() => setMode('upload')}>
          {t.uploadTab}
        </button>
        {liveEnabled && (
          <button role="tab" aria-selected={mode === 'live'} onClick={() => setMode('live')}>
            {t.liveTab}
          </button>
        )}
      </div>

      {mode === 'live' ? (
        <div className="stack">
          <p className="muted">{t.liveHint}</p>
          <div className="checks">
            {liveStations.map((st) => (
              <label key={st.name} className="check">
                <input
                  type="checkbox"
                  checked={livePicked.includes(st.name)}
                  onChange={() =>
                    setLivePicked((p) =>
                      p.includes(st.name) ? p.filter((x) => x !== st.name) : p.length < MAX_STATIONS ? [...p, st.name] : p,
                    )
                  }
                />
                {st.label}
              </label>
            ))}
          </div>
          <button
            className="primary"
            disabled={livePicked.length === 0 || busy}
            onClick={() =>
              run(async () => {
                const d = await api.startLive(livePicked, personaId || undefined)
                if (d.session) onStarted(d.session.id)
              })
            }
          >
            {t.startLive}
          </button>
        </div>
      ) : mode === 'recordings' ? (
        <div className="stack">
          {collections && collections.length === 0 && <p className="muted">{t.noRecordings}</p>}
          {current && <p className="muted">{recordingSpan(t.collection, current, lang === 'fr' ? 'fr-FR' : 'en-GB')}</p>}
          <fieldset className="field">
            <legend>
              {t.stations} ({stations.length}/{MAX_STATIONS})
            </legend>
            <div className="checks">
              {current?.stations.map((s) => (
                <label key={s.station} className="check">
                  <input type="checkbox" checked={stations.includes(s.station)} onChange={() => toggle(s.station)} />
                  {s.station.toUpperCase()} <span className="muted">({s.files})</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="field">
            <span>{t.speed}</span>
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  ×{s}
                </option>
              ))}
            </select>
          </label>
          <button
            className="primary"
            disabled={!collection || stations.length === 0 || busy}
            onClick={() =>
              run(async () => {
                const d = await api.start(collection, stations, speed, personaId || undefined)
                if (d.session) onStarted(d.session.id)
              })
            }
          >
            {t.start}
          </button>
        </div>
      ) : (
        <div className="stack">
          <label className="drop" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
            <input
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <strong>{file ? file.name : t.chooseFile}</strong>
            <span className="muted">{file ? `${(file.size / 1e6).toFixed(1)} Mo` : t.dropHint}</span>
          </label>
          <label className="field">
            <span>{t.station}</span>
            <input value={uploadStation} placeholder={t.stationPlaceholder} onChange={(e) => setUploadStation(e.target.value)} />
          </label>
          {progress !== null && (
            <div className="bar" aria-label={t.uploading}>
              <div style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
          <button
            className="primary"
            disabled={!file || busy}
            onClick={() =>
              file &&
              run(async () => {
                const { id } = await api.upload(file, uploadStation, setProgress)
                setFile(null)
                onStarted(id)
              })
            }
          >
            {busy ? t.uploading : t.startUpload}
          </button>
        </div>
      )}
      {error && (
        <p className="error">
          {t.error} : {error}
        </p>
      )}
    </section>
  )
}
