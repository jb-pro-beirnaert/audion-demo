import { useEffect, useMemo, useState, type DragEvent } from 'react'
import { api, type Recording } from '../api'
import { useI18n } from '../i18n'

/** Upload a file, or pick a recording from RADIO_DIR. Calls onStarted with the new session id. */
export function SourcePanel({ onStarted }: { onStarted: (id: string) => void }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<'upload' | 'recordings'>('upload')
  const [file, setFile] = useState<File | null>(null)
  const [station, setStation] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [recordings, setRecordings] = useState<Recording[] | null>(null)
  const [picked, setPicked] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (tab !== 'recordings' || recordings) return
    api.recordings().then(setRecordings, (e: Error) => setError(e.message))
  }, [tab, recordings])

  const groups = useMemo(() => {
    const m = new Map<string, Recording[]>()
    for (const r of recordings ?? []) {
      const key = `${r.date ?? '—'} · ${r.station}`
      m.set(key, [...(m.get(key) ?? []), r])
    }
    return [...m.entries()]
  }, [recordings])

  const run = async (start: () => Promise<{ id: string }>) => {
    setError(null)
    setBusy(true)
    try {
      onStarted((await start()).id)
      setFile(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    const f = e.dataTransfer.files[0]
    if (f) setFile(f)
  }

  return (
    <section className="card">
      <h2>{t.source}</h2>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'upload'} onClick={() => setTab('upload')}>
          {t.uploadTab}
        </button>
        <button role="tab" aria-selected={tab === 'recordings'} onClick={() => setTab('recordings')}>
          {t.recordingsTab}
        </button>
      </div>

      {tab === 'upload' ? (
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
            <input value={station} placeholder={t.stationPlaceholder} onChange={(e) => setStation(e.target.value)} />
          </label>
          {progress !== null && (
            <div className="bar" aria-label={t.uploading}>
              <div style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
          <button
            className="primary"
            disabled={!file || busy}
            onClick={() => file && run(() => api.upload(file, station, setProgress))}
          >
            {busy ? t.uploading : t.startUpload}
          </button>
        </div>
      ) : (
        <div className="stack">
          {recordings && recordings.length === 0 && <p className="muted">{t.noRecordings}</p>}
          <select value={picked} onChange={(e) => setPicked(e.target.value)} disabled={!recordings?.length}>
            <option value="">{t.pickRecording}</option>
            {groups.map(([group, recs]) => (
              <optgroup key={group} label={group}>
                {recs.map((r) => (
                  <option key={r.path} value={r.path}>
                    {r.file}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button className="primary" disabled={!picked || busy} onClick={() => run(() => api.processRecording(picked))}>
            {t.analyse}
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
