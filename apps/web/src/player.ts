// Gapless chunk player (Web Audio): plays a station's 30 s chunks from Garage back to back.
// Chunks overlap by 2 s; each one is played only over the part it owns (overlap cut in its
// middle, as core-api does for words), so the audio timeline matches the transcript.

export type PlayableChunk = { index: number; startMs: number; endMs: number; last: boolean; url: string }

type Segment = { ctxStart: number; posStart: number; duration: number }

const OVERLAP_MS = 2_000
const STRIDE_MS = 28_000
/** Audio scheduled ahead of the playhead. */
const AHEAD_S = 6

export class ChunkPlayer {
  private ctx: AudioContext | null = null
  private chunks = new Map<number, PlayableChunk>()
  private buffers = new Map<number, Promise<AudioBuffer>>()
  private sources: AudioBufferSourceNode[] = []
  private segments: Segment[] = []
  private nextPos = 0
  private nextCtx = 0
  private timer: ReturnType<typeof setInterval> | null = null
  /** Playback stops here (replay of a single ad); null = play on. */
  private untilMs: number | null = null
  private generation = 0
  playing = false

  setChunks(chunks: PlayableChunk[]) {
    for (const c of chunks) this.chunks.set(c.index, c)
  }

  /** Index of the chunk that owns a position (same split as core-api's ownedRange). */
  private owner(posMs: number): number {
    return Math.max(0, Math.floor((posMs - OVERLAP_MS / 2) / STRIDE_MS))
  }

  private ownedEnd(c: PlayableChunk) {
    return c.last ? c.endMs : c.startMs + STRIDE_MS + OVERLAP_MS / 2
  }

  private load(c: PlayableChunk) {
    let p = this.buffers.get(c.index)
    if (!p) {
      p = fetch(c.url)
        .then((r) => {
          if (!r.ok) throw new Error(`chunk ${c.index}: HTTP ${r.status}`)
          return r.arrayBuffer()
        })
        .then((b) => this.ctx!.decodeAudioData(b))
      p.catch(() => this.buffers.delete(c.index))
      this.buffers.set(c.index, p)
    }
    return p
  }

  async play(fromMs: number, untilMs: number | null = null) {
    this.stop()
    this.untilMs = untilMs
    this.ctx ??= new AudioContext()
    await this.ctx.resume()
    this.playing = true
    this.nextPos = Math.max(0, fromMs)
    this.nextCtx = this.ctx.currentTime + 0.15
    const gen = ++this.generation
    const tick = () => void this.fill(gen)
    this.timer = setInterval(tick, 400)
    tick()
  }

  private async fill(gen: number) {
    const ctx = this.ctx
    if (!ctx || gen !== this.generation) return
    // Fell behind (chunk not ready yet): restart the schedule from now.
    if (this.nextCtx < ctx.currentTime) this.nextCtx = ctx.currentTime + 0.1
    while (gen === this.generation && this.nextCtx - ctx.currentTime < AHEAD_S) {
      const c = this.chunks.get(this.owner(this.nextPos))
      if (!c) return // not emitted yet: try again on the next tick
      let buffer: AudioBuffer
      try {
        buffer = await this.load(c)
      } catch {
        return
      }
      if (gen !== this.generation) return
      const end = this.untilMs !== null ? Math.min(this.ownedEnd(c), this.untilMs) : this.ownedEnd(c)
      const offset = (this.nextPos - c.startMs) / 1000
      const duration = Math.min((end - this.nextPos) / 1000, buffer.duration - offset)
      if (duration <= 0.01) {
        if (c.last || (this.untilMs !== null && this.nextPos >= this.untilMs)) return this.finish()
        this.nextPos = end
        continue
      }
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.connect(ctx.destination)
      const when = Math.max(this.nextCtx, ctx.currentTime)
      src.start(when, offset, duration)
      this.sources.push(src)
      this.segments.push({ ctxStart: when, posStart: this.nextPos, duration })
      this.nextCtx = when + duration
      this.nextPos = end
      // Free what is behind the playhead.
      this.segments = this.segments.filter((s) => s.ctxStart + s.duration > ctx.currentTime - 1)
      for (const idx of this.buffers.keys()) if (idx < c.index - 1) this.buffers.delete(idx)
      if (c.last || (this.untilMs !== null && end >= this.untilMs)) return this.finish()
    }
  }

  private finish() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Position (ms in the station audio) being heard now; null when silent. */
  position(): number | null {
    const ctx = this.ctx
    if (!ctx || !this.playing) return null
    const t = ctx.currentTime
    // Scheduling finished and everything played: playback is over.
    if (!this.timer && this.segments.every((x) => x.ctxStart + x.duration < t)) {
      this.playing = false
      return null
    }
    const s = this.segments.find((x) => t >= x.ctxStart && t < x.ctxStart + x.duration)
    if (s) return s.posStart + (t - s.ctxStart) * 1000
    const before = this.segments.filter((x) => x.ctxStart <= t).at(-1)
    return before ? before.posStart + before.duration * 1000 : null
  }

  stop() {
    this.generation++
    this.finish()
    for (const s of this.sources) {
      try {
        s.stop()
      } catch {
        // already stopped
      }
    }
    this.sources = []
    this.segments = []
    this.playing = false
  }

  /** Forget the chunks (station switch). */
  clear() {
    this.stop()
    this.chunks.clear()
    this.buffers.clear()
  }
}
