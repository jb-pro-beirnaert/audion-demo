import { useEffect, useState } from 'react'
import { api, traceUrl, type BehindTheScenes as Data } from '../api'
import { useI18n } from '../i18n'

type Cfg = { langfuseBaseUrl: string; langfuseProjectId: string | null } | null
const pct = (x: number | undefined) => (x === undefined ? '—' : `${Math.round(x * 100)} %`)
const usd = (x: number | null | undefined, digits = 3) => (x === null || x === undefined ? '—' : `$${x.toFixed(digits)}`)

/** Behind the scenes (specs/v6): measured quality, costs per audio hour, latency, traces. */
export function BehindTheScenes(props: { sessionId: string; version: number; config: Cfg }) {
  const { t } = useI18n()
  const [scope, setScope] = useState<'session' | 'all'>('session')
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      api.behindTheScenes(scope === 'session' ? props.sessionId : undefined).then(
        (d) => {
          setData(d)
          setError(null)
        },
        (e: Error) => setError(e.message),
      )
    }, 500)
    return () => clearTimeout(timer)
  }, [scope, props.sessionId, props.version])

  if (error) return <p className="error">{error}</p>
  if (!data) return <p className="muted">…</p>
  const det = data.evals.detection?.scores
  const ana = data.evals.analyst?.scores
  const ca = data.evals['counter-ad']?.scores
  const chat = data.evals.chat?.scores
  const experiments = data.evals.experiments?.runs as
    | { run: string; model: string; strict_precision: number; strict_recall: number; loose_recall: number }[]
    | undefined

  return (
    <div className="stack bts">
      <section className="card filters">
        <label className="field">
          <span>{t.scope}</span>
          <select value={scope} onChange={(e) => setScope(e.target.value as 'session' | 'all')}>
            <option value="session">{t.scopeSession}</option>
            <option value="all">{t.scopeAll}</option>
          </select>
        </label>
        <p className="muted">{t.btsHint}</p>
      </section>

      <section className="kpis">
        <div className="card kpi">
          <span className="muted">{t.detectionPR}</span>
          <strong>
            {pct(det?.strict_precision)} / {pct(det?.strict_recall)}
          </strong>
          <span className="muted small">{data.evals.detection ? `${t.lastEval} ${new Date(data.evals.detection.at).toLocaleDateString()}` : t.noEval}</span>
        </div>
        <div className="card kpi">
          <span className="muted">{t.analystBrandSector}</span>
          <strong>
            {pct(ana?.brand_accuracy)} / {pct(ana?.sector_accuracy)}
          </strong>
        </div>
        <div className="card kpi">
          <span className="muted">{t.costPerHour}</span>
          <strong>{usd(data.costs.perAudioHourUsd)}</strong>
          <span className="muted small">
            {data.audio.hours.toFixed(2)} h · {usd(data.costs.totalUsd)}
          </span>
        </div>
        <div className="card kpi">
          <span className="muted">{t.cacheHits}</span>
          <strong>
            {data.transcriptionCache.fromCache}/{data.transcriptionCache.transcribed}
          </strong>
          <span className="muted small">
            {data.audio.speechChunks}/{data.audio.chunks} {t.speechChunks}
          </span>
        </div>
      </section>

      <div className="columns">
        <section className="card">
          <h3>{t.costsByService}</h3>
          <table className="table">
            <thead>
              <tr>
                <th>{t.service}</th>
                <th>{t.provider}</th>
                <th className="num">{t.calls}</th>
                <th className="num">{t.latency}</th>
                <th className="num">{t.cost}</th>
                <th className="num">{t.perHour}</th>
              </tr>
            </thead>
            <tbody>
              {data.costs.byService.map((c) => (
                <tr key={`${c.service}-${c.provider}-${c.model}`}>
                  <td>{c.service}</td>
                  <td className="muted">
                    {c.provider}/{c.model}
                  </td>
                  <td className="num">{c.calls}</td>
                  <td className="num">{c.avgLatencyMs ? `${(c.avgLatencyMs / 1000).toFixed(1)} s` : '—'}</td>
                  <td className="num">{usd(c.usd, 4)}</td>
                  <td className="num">{usd(c.perAudioHourUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h3>{t.evals}</h3>
          <ul className="evals">
            <li>
              {t.evalDetection}: P {pct(det?.strict_precision)} · R {pct(det?.strict_recall)} · {t.loose} R {pct(det?.loose_recall)}
            </li>
            <li>
              {t.evalAnalyst}: {t.brand} {pct(ana?.brand_accuracy)} · {t.sectorLabel} {pct(ana?.sector_accuracy)}
            </li>
            <li>
              {t.evalCounterAd}: {pct(ca?.pass_rate)} · {t.judge} {ca?.judge_average?.toFixed(2) ?? '—'}/5
            </li>
            <li>
              {t.evalChat}: {pct(chat?.right_tool_rate)}
            </li>
          </ul>
          {ca?.pipeline_pass_rate !== undefined && (
            <>
              <h4>{t.agentVsPipeline}</h4>
              <table className="table">
                <thead>
                  <tr>
                    <th />
                    <th className="num">{t.passRate}</th>
                    <th className="num">{t.judge}</th>
                    <th className="num">{t.agentCritic}</th>
                    <th className="num">{t.agentToolsShort}</th>
                    <th className="num">{t.latency}</th>
                    <th className="num">{t.costPerRun}</th>
                  </tr>
                </thead>
                <tbody>
                  {(['', 'pipeline_'] as const).map((p) => (
                    <tr key={p}>
                      <td>{p ? t.modePipeline : t.modeAgent}</td>
                      <td className="num">{pct(ca[`${p}pass_rate`])}</td>
                      <td className="num">{ca[`${p}judge_average`]?.toFixed(2) ?? '—'}</td>
                      <td className="num">{ca[`${p}critic_reviews_average`]?.toFixed(1) ?? '—'}</td>
                      <td className="num">{ca[`${p}tool_calls_average`]?.toFixed(1) ?? '—'}</td>
                      <td className="num">{ca[`${p}latency_s_average`] !== undefined ? `${ca[`${p}latency_s_average`]!.toFixed(0)} s` : '—'}</td>
                      <td className="num">{usd(ca[`${p}cost_usd_average`], 4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {experiments && (
            <>
              <h4>{t.experiments}</h4>
              <table className="table">
                <thead>
                  <tr>
                    <th>Run</th>
                    <th className="num">P</th>
                    <th className="num">R</th>
                    <th className="num">{t.loose} R</th>
                  </tr>
                </thead>
                <tbody>
                  {experiments.map((r) => (
                    <tr key={r.run} title={r.model}>
                      <td>{r.run}</td>
                      <td className="num">{pct(r.strict_precision)}</td>
                      <td className="num">{pct(r.strict_recall)}</td>
                      <td className="num">{pct(r.loose_recall)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      </div>

      <section className="card">
        <h3>{t.traces}</h3>
        <ul className="evals">
          {data.traces.ads.map((a) => (
            <li key={a.id}>
              {a.station.toUpperCase()} · {a.brand ?? t.ad} ·{' '}
              {a.detector && (
                <a href={traceUrl(props.config, a.detector)!} target="_blank" rel="noreferrer">
                  {t.detectorTrace}
                </a>
              )}
              {a.analyst && (
                <>
                  {' · '}
                  <a href={traceUrl(props.config, a.analyst)!} target="_blank" rel="noreferrer">
                    {t.analystTrace}
                  </a>
                </>
              )}
            </li>
          ))}
          {data.traces.counterAds.map((c) => (
            <li key={c.id}>
              {t.counterAd} {c.brand} ·{' '}
              <a href={traceUrl(props.config, c.trace)!} target="_blank" rel="noreferrer">
                trace
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
