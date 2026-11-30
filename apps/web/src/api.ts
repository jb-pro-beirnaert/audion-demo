// core-api client (proxied under /api by Vite).

export type SessionStatus = 'pending' | 'processing' | 'done' | 'failed'

export type Session = {
  id: string
  mode: 'upload' | 'recordings'
  station: string
  sourceName: string
  durationMs: number | null
  status: SessionStatus
  chunksTotal: number
  chunksDone: number
  error: string | null
  createdAt: string
  settledMs?: number
  estimatedCostUsd?: number
}

export type Ad = {
  id: string
  station: string
  startMs: number
  endMs: number
  status: 'open' | 'closed'
  confidence: number
  cues: string[]
}

/** [word, startMs, endMs] */
export type WordTuple = [string, number, number]

export type Recording = { path: string; date: string | null; station: string; file: string }

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null
    throw new Error(body?.message ?? `HTTP ${res.status}`)
  }
  return (await res.json()) as T
}

export const api = {
  sessions: () => fetch('/api/sessions').then((r) => json<Session[]>(r)),
  session: (id: string) => fetch(`/api/sessions/${id}`).then((r) => json<Session>(r)),
  transcript: (id: string) => fetch(`/api/sessions/${id}/transcript`).then((r) => json<WordTuple[]>(r)),
  ads: (id: string) => fetch(`/api/sessions/${id}/ads`).then((r) => json<Ad[]>(r)),
  audioUrl: (id: string) => `/api/sessions/${id}/audio`,
  recordings: () => fetch('/api/recordings').then((r) => json<Recording[]>(r)),
  processRecording: (path: string) =>
    fetch('/api/recordings/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).then((r) => json<{ id: string }>(r)),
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

export const formatTime = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}
