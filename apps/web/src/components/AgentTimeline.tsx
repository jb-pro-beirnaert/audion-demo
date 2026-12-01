import { useEffect, useRef, useState } from 'react'
import { api, traceUrl, type AgentEvent, type AgentRunWithEvents } from '../api'
import { useI18n } from '../i18n'

// Live reasoning timeline of the riposte agent (specs/v8): what it looks up, what it finds,
// how it loops, what the critic says, what it decides. Pairs note / call / result by `call`.

type Phase = 'research' | 'writing' | 'review' | 'plan' | 'submit'
const PHASES: Phase[] = ['research', 'writing', 'review', 'plan', 'submit']

const TOOLS: Record<string, { icon: string; phase: Phase }> = {
  ad_transcript: { icon: '📻', phase: 'research' },
  competitor_airings: { icon: '📍', phase: 'research' },
  share_of_voice: { icon: '📊', phase: 'research' },
  sector_ads: { icon: '🗂️', phase: 'research' },
  brand_profile: { icon: '🏷️', phase: 'research' },
  tried_angles: { icon: '↺', phase: 'research' },
  check_script: { icon: '✍️', phase: 'writing' },
  measure_voice: { icon: '⏱️', phase: 'writing' },
  ask_critic: { icon: '🧐', phase: 'review' },
  propose_media_plan: { icon: '📅', phase: 'plan' },
  submit_spot: { icon: '📦', phase: 'submit' },
}

type Row =
  | { type: 'tool'; key: string; tool: string; title: string; why: string | null; result: AgentEvent | null; nth: number; handoff: boolean }
  | { type: 'thought'; key: string; text: string }
  | { type: 'decision'; key: string; text: string }
  | { type: 'end'; key: string; text: string; failed: boolean }

const isBad = (e: AgentEvent | null) => {
  const d = e?.data ?? {}
  return d.error === true || d.ok === false || d.accepted === false || d.pass === false || d.fits === false
}

function rowsOf(run: AgentRunWithEvents): Row[] {
  const rows: Row[] = []
  const byCall = new Map<number, Extract<Row, { type: 'tool' }>>()
  const seen = new Map<string, number>()
  const toolRow = (call: number) => {
    let r = byCall.get(call)
    if (!r) {
      r = { type: 'tool', key: `c${call}`, tool: '', title: '', why: null, result: null, nth: 0, handoff: false }
      byCall.set(call, r)
      rows.push(r)
    }
    return r
  }
  for (const e of run.events) {
    const call = typeof e.data?.call === 'number' ? e.data.call : null
    if (call !== null && (e.kind === 'note' || e.kind === 'tool_call' || e.kind === 'handoff' || e.kind === 'tool_result')) {
      const r = toolRow(call)
      if (e.kind === 'note') r.why = e.label
      else if (e.kind === 'tool_result') r.result = e
      else {
        r.tool = String(e.data?.tool ?? '')
        r.title = e.label
        r.handoff = e.kind === 'handoff'
        r.nth = (seen.get(r.tool) ?? 0) + 1
        seen.set(r.tool, r.nth)
      }
    } else if (e.kind === 'note') rows.push({ type: 'thought', key: `e${e.seq}`, text: e.label })
    else if (e.kind === 'decision') rows.push({ type: 'decision', key: `e${e.seq}`, text: e.label })
    else if (e.kind === 'finished' || e.kind === 'failed') rows.push({ type: 'end', key: `e${e.seq}`, text: e.label, failed: e.kind === 'failed' })
  }
  return rows
}

const usd = (x: number) => `$${x < 0.01 ? x.toFixed(4) : x.toFixed(3)}`
const secs = (from: string, to: string | null, now: number) => Math.max(0, Math.round(((to ? Date.parse(to) : now) - Date.parse(from)) / 1000))

export function AgentTimeline(props: { counterAdId: string; attempt: number; version: number; onRuns?: (runs: AgentRunWithEvents[]) => void }) {
  const { t } = useI18n()
  const [runs, setRuns] = useState<AgentRunWithEvents[]>([])
  const [cfg, setCfg] = useState<{ langfuseBaseUrl: string; langfuseProjectId: string | null } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const listRef = useRef<HTMLOListElement>(null)
  const { onRuns } = props

  useEffect(() => {
    api.config().then(setCfg, () => undefined)
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      api.agentRunsFor('counter_ad', props.counterAdId, props.attempt).then((r) => {
        setRuns(r)
        onRuns?.(r)
      }, () => undefined)
    }, 120)
    return () => clearTimeout(timer)
  }, [props.counterAdId, props.attempt, props.version, onRuns])

  const main = runs.find((r) => r.agent === 'riposte' && !r.parentRunId)
  const running = main?.status === 'running'

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])

  // Follow the newest step.
  const count = main?.events.length ?? 0
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [count])

  if (!main) return <p className="muted">{t.agentStarting}</p>

  const rows = rowsOf(main)
  const critics = runs.filter((r) => r.parentRunId === main.id)
  const cost = runs.reduce((s, r) => s + r.costUsd, 0)
  const phaseState = (p: Phase) => {
    const tools = rows.filter((r): r is Extract<Row, { type: 'tool' }> => r.type === 'tool' && TOOLS[r.tool]?.phase === p)
    if (!tools.length) return 'todo'
    if (p === 'submit' && main.status === 'done') return 'done'
    const last = rows.filter((r) => r.type === 'tool').at(-1) as Extract<Row, { type: 'tool' }> | undefined
    if (running && last && TOOLS[last.tool]?.phase === p) return 'active'
    return 'done'
  }
  const link = traceUrl(cfg, main.langfuseTraceId)
  const last = rows.at(-1)

  return (
    <div className="agent-timeline">
      <div className="at-head">
        <div className="at-who">
          <span className={`at-dot ${main.status}`} aria-hidden />
          <strong>{t.agent_riposte}</strong>
          <span className="muted small">{running ? t.agentWorking : main.status === 'done' ? t.agentDone : t.agentFailed}</span>
        </div>
        <div className="at-stats mono">
          <span title={t.agentSteps}>{main.steps} {t.agentStepsShort}</span>
          <span title={t.agentTools}>{main.toolCalls} {t.agentToolsShort}</span>
          <span title={t.agentCritic}>{critics.length} 🧐</span>
          <span>{secs(main.startedAt, main.endedAt, now)} s</span>
          <span>{usd(cost)}</span>
          {link && (
            <a href={link} target="_blank" rel="noreferrer">
              Langfuse ↗
            </a>
          )}
        </div>
      </div>

      <ol className="at-phases">
        {PHASES.map((p) => (
          <li key={p} className={phaseState(p)}>
            {t[`phase_${p}`]}
          </li>
        ))}
      </ol>

      <ol className="at-list" ref={listRef}>
        {rows.map((r) => {
          if (r.type === 'thought') return <li key={r.key} className="at-thought" lang="fr">💭 {r.text}</li>
          if (r.type === 'decision') return <li key={r.key} className="at-decision" lang="fr">★ {r.text}</li>
          if (r.type === 'end') return <li key={r.key} className={`at-end ${r.failed ? 'failed' : ''}`} lang="fr">{r.failed ? '✕' : '✓'} {r.text}</li>
          const meta = TOOLS[r.tool]
          const bad = isBad(r.result)
          return (
            <li key={r.key} className={`at-step ${r.result ? (bad ? 'bad' : 'good') : 'pending'} ${r.handoff ? 'handoff' : ''}`}>
              <span className="at-icon" aria-hidden>{meta?.icon ?? '•'}</span>
              <div className="at-body">
                <div className="at-title" lang="fr">
                  {r.title}
                  {r.nth > 1 && <span className="at-loop" title={t.agentLoop}>↻ {r.nth}</span>}
                </div>
                {r.why && <div className="at-why" lang="fr">{r.why}</div>}
                <div className="at-result" lang="fr">
                  {r.result ? r.result.label : <span className="at-wait">{t.agentWaiting}</span>}
                </div>
              </div>
            </li>
          )
        })}
        {running && !(last?.type === 'tool' && !last.result) && (
          <li className="at-thinking" aria-live="polite">
            <span /> <span /> <span />
          </li>
        )}
      </ol>
    </div>
  )
}
