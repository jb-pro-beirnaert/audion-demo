// core-api client (proxied under /api by Vite).

export type SessionStatus = 'pending' | 'processing' | 'paused' | 'done' | 'failed'

export type ClockState = { positionMs: number; speed: number; paused: boolean; atUnixMs: number }

export type SessionStation = {
  station: string
  airedAtBase: string | null
  chunksTotal: number | null
  done: boolean
}

export type Session = {
  id: string
  mode: 'upload' | 'recordings' | 'live'
  sourceName: string
  speed: number
  status: SessionStatus
  clock: ClockState | null
  error: string | null
  createdAt: string
  stations: SessionStation[]
  detectorState?: { station: string; settledMs: number; continuousMs: number; finished: boolean }[]
  estimatedCostUsd?: number
}

export type IngestState = {
  state: 'idle' | 'preparing' | 'running' | 'paused' | 'finished'
  clock?: ClockState
  stations?: { station: string; durationMs: number; chunks: number; emitted: number; finished: boolean; error?: string }[]
}

export type DemoState = { session: Session | null; ingest: IngestState | null; speeds: number[] }

export type Ad = {
  id: string
  station: string
  startMs: number
  endMs: number
  status: 'open' | 'closed'
  confidence: number
  cues: string[]
}

export type ChunkInfo = {
  station: string
  index: number
  startMs: number
  endMs: number
  type: 'speech' | 'music' | 'failed'
  status: 'pending' | 'transcribed' | 'ignored' | 'failed'
  last: boolean
  url?: string | null
}

/** [word, startMs, endMs] */
export type WordTuple = [string, number, number]

export type Collection = {
  collection: string
  stations: { station: string; files: number; from: string | null; to: string | null }[]
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null
    throw new Error(body?.message ?? `HTTP ${res.status}`)
  }
  return (await res.json()) as T
}

const post = <T>(path: string, body?: unknown) =>
  fetch(`/api${path}`, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => json<T>(r))

export const api = {
  sessions: () => fetch('/api/sessions').then((r) => json<Session[]>(r)),
  session: (id: string) => fetch(`/api/sessions/${id}`).then((r) => json<Session>(r)),
  transcript: (id: string) =>
    fetch(`/api/sessions/${id}/transcript`).then((r) => json<Record<string, WordTuple[]>>(r)),
  ads: (id: string) => fetch(`/api/sessions/${id}/ads`).then((r) => json<Ad[]>(r)),
  chunks: (id: string, station: string) =>
    fetch(`/api/sessions/${id}/stations/${station}/chunks`).then((r) => json<ChunkInfo[]>(r)),
  recordings: () => fetch('/api/recordings').then((r) => json<Collection[]>(r)),
  demoState: () => fetch('/api/demo/state').then((r) => json<DemoState>(r)),
  start: (collection: string, stations: string[], speed: number) =>
    post<DemoState>('/demo/start', { collection, stations, speed }),
  pause: () => post<DemoState>('/demo/pause'),
  resume: () => post<DemoState>('/demo/resume'),
  speed: (speed: number) => post<DemoState>('/demo/speed', { speed }),
  reset: (sessionId?: string) => post<{ reset: string | null }>('/demo/reset', { sessionId }),
  events: (sessionId: string) => new EventSource(`/api/events?sessionId=${sessionId}`),
  /** Upload with progress (fetch has no upload progress). */
  upload: (file: File, station: string, onProgress: (ratio: number) => void) =>
    new Promise<{ id: string }>((resolve, reject) => {
      const form = new FormData()
      form.append('station', station)
      form.append('file', file)
      const xhr = new XMLHttpRequest()
      xhr.open('POST', '/api/uploads')
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
      xhr.onload = () => {
        try {
          const body = JSON.parse(xhr.responseText) as { id?: string; message?: string }
          if (xhr.status < 300 && body.id) resolve({ id: body.id })
          else reject(new Error(body.message ?? `HTTP ${xhr.status}`))
        } catch {
          reject(new Error(`HTTP ${xhr.status}`))
        }
      }
      xhr.onerror = () => reject(new Error('Network error'))
      xhr.send(form)
    }),
}

/** Position of the simulated clock now, interpolated from the last snapshot. */
export function clockNow(clock: ClockState | null | undefined, now = Date.now()) {
  if (!clock) return 0
  return clock.paused ? clock.positionMs : clock.positionMs + (now - clock.atUnixMs) * clock.speed
}

export const formatTime = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** Wall-clock time of a position, when the station has a known air time. */
export const airedAt = (base: string | null | undefined, ms: number) =>
  base
    ? new Date(new Date(base).getTime() + ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : null
