import { useEffect, useMemo, useState } from 'react'
import { api, formatTime, PARIS, sectorColor, type Dashboard as Data, type DashboardFilters } from '../api'
import { useI18n } from '../i18n'

const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: PARIS })
const pct = (x: number) => `${Math.round(x * 100)} %`

/** Who advertises what, where and when (specs/v3): share of voice, airing timeline, alerts. */
/** persona (V9): its watched sectors come first and its watched brands are marked. */
export function Dashboard(props: { sessionId: string; version: number; persona?: { name: string; sectors: string[]; brands: string[] } | null }) {
  const { t, sector: sectorName } = useI18n()
  const [scope, setScope] = useState<'session' | 'all'>('session')
  const [filters, setFilters] = useState<DashboardFilters>({})
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Refresh on filter change and, debounced, whenever an ad changes (live during a session).
  useEffect(() => {
    const timer = setTimeout(() => {
      api
        .dashboard({ ...filters, sessionId: scope === 'session' ? props.sessionId : undefined })
        .then((d) => {
          setData(d)
          setError(null)
        }, (e: Error) => setError(e.message))
    }, 600)
    return () => clearTimeout(timer)
  }, [filters, scope, props.sessionId, props.version])

  const set = (k: keyof DashboardFilters, v: string) => setFilters((f) => ({ ...f, [k]: v || undefined }))

  return (
    <div className="dashboard stack viz-root">
      <section className="card filters">
        <label className="field">
          <span>{t.scope}</span>
          <select value={scope} onChange={(e) => setScope(e.target.value as 'session' | 'all')}>
            <option value="session">{t.scopeSession}</option>
            <option value="all">{t.scopeAll}</option>
          </select>
        </label>
        <label className="field">
          <span>{t.station}</span>
          <select value={filters.station ?? ''} onChange={(e) => set('station', e.target.value)}>
            <option value="">{t.all}</option>
            {data?.options.stations.map((s) => (
              <option key={s} value={s}>
                {s.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t.sectorLabel}</span>
          <select value={filters.sector ?? ''} onChange={(e) => set('sector', e.target.value)}>
            <option value="">{t.all}</option>
            {data?.options.sectors.map((s) => (
              <option key={s} value={s}>
                {sectorName(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t.from}</span>
          <input type="datetime-local" value={filters.from ?? ''} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label className="field">
          <span>{t.to}</span>
          <input type="datetime-local" value={filters.to ?? ''} onChange={(e) => set('to', e.target.value)} />
        </label>
      </section>

      {error && <p className="error">{error}</p>}
      {data && (
        <>
          <section className="kpis">
            <div className="card kpi">
              <span className="muted">{t.airings}</span>
              <strong>{data.totals.airings}</strong>
            </div>
            <div className="card kpi">
              <span className="muted">{t.brandsCount}</span>
              <strong>{new Set(data.timeline.flatMap((a) => (a.brand ? [a.brand] : []))).size}</strong>
            </div>
            <div className="card kpi">
              <span className="muted">{t.adTime}</span>
              <strong>{formatTime(data.totals.durationMs)}</strong>
            </div>
            <div className="card kpi">
              <span className="muted">{t.period}</span>
              <strong className="small">
                {data.period.from && data.period.to ? `${time(data.period.from)} – ${time(data.period.to)}` : '—'}
              </strong>
            </div>
          </section>

          <div className="columns">
            <ShareOfVoice data={data} persona={props.persona ?? null} />
            <section className="card">
              <h3>{t.alerts}</h3>
              {data.alerts.length === 0 ? (
                <p className="muted">{t.noAlerts}</p>
              ) : (
                <ul className="alerts">
                  {data.alerts.map((a) => (
                    <li key={`${a.kind}-${a.brand}`}>
                      <span className={`alert-kind ${a.kind}`}>{a.kind === 'new_advertiser' ? `✦ ${t.newAdvertiser}` : `▲ ${t.doubling}`}</span>
                      <strong>{a.brand}</strong>
                      <span className="muted">
                        {a.sector ? sectorName(a.sector) : ''}
                        {a.kind === 'new_advertiser' && a.station ? ` · ${a.station.toUpperCase()}` : ''}
                        {a.kind === 'new_advertiser' && a.at ? ` · ${time(a.at)}` : ''}
                        {a.kind === 'doubling' ? ` · ${a.before} → ${a.after} ${t.airings.toLowerCase()}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <Timeline data={data} />
        </>
      )}
    </div>
  )
}

/** Share of voice: per sector, each brand's share of the sector's ad time (bars in the sector's colour). */
function ShareOfVoice({ data, persona }: { data: Data; persona: { name: string; sectors: string[]; brands: string[] } | null }) {
  const { t, sector: sectorName } = useI18n()
  const key = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const watchedBrands = new Set((persona?.brands ?? []).map(key))
  const watchedSector = (sector: string) => persona?.sectors.includes(sector) ?? false
  const sectors = [...data.shareOfVoice].sort((a, b) => Number(watchedSector(b.sector)) - Number(watchedSector(a.sector)))
  return (
    <section className="card">
      <h3>{t.shareOfVoice}</h3>
      <p className="muted">{t.sovHint}</p>
      {data.shareOfVoice.length === 0 && <p className="muted">{t.noData}</p>}
      <div className="sov">
        {sectors.map((s) => (
          <div key={s.sector} className={`sov-sector ${watchedSector(s.sector) ? 'watched' : ''}`}>
            <h4>
              <i style={{ background: sectorColor(s.sector) }} aria-hidden /> {sectorName(s.sector)}
              {watchedSector(s.sector) && persona && <span className="competitor-tag">{t.yourMarket}</span>}
              <span className="muted">
                {' '}
                · {s.airings} {t.airings.toLowerCase()} · {formatTime(s.durationMs)}
              </span>
            </h4>
            <table>
              <tbody>
                {s.brands.map((b) => (
                  <tr key={b.brand} title={`${b.brand}: ${b.airings} ${t.airings.toLowerCase()}, ${formatTime(b.durationMs)}, ${pct(b.share)}`}>
                    <th scope="row" className={watchedBrands.has(key(b.brand)) ? 'watched-brand' : ''}>
                      {b.brand}
                    </th>
                    <td className="bar-cell">
                      <span style={{ width: `${Math.max(2, b.share * 100)}%`, background: sectorColor(s.sector) }} />
                    </td>
                    <td className="mono">{pct(b.share)}</td>
                    <td className="mono muted">×{b.airings}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </section>
  )
}

/** Airings over time, one row per station; each mark is an ad coloured by sector. */
function Timeline({ data }: { data: Data }) {
  const { t, sector: sectorName } = useI18n()
  const [hover, setHover] = useState<Data['timeline'][number] | null>(null)
  const stations = useMemo(() => [...new Set(data.timeline.map((a) => a.station))].sort(), [data])
  const sectors = useMemo(() => [...new Set(data.timeline.map((a) => a.sector ?? 'other'))], [data])
  if (data.timeline.length === 0) return null

  const t0 = new Date(data.timeline[0]!.airedAt).getTime()
  const last = data.timeline.at(-1)!
  const t1 = Math.max(new Date(last.airedAt).getTime() + last.durationMs, t0 + 60_000)
  const W = 1000
  const ROW = 34
  const LEFT = 80
  const H = stations.length * ROW + 28
  const x = (ms: number) => LEFT + ((ms - t0) / (t1 - t0)) * (W - LEFT - 10)
  const ticks = Array.from({ length: 6 }, (_, k) => t0 + ((t1 - t0) * k) / 5)

  return (
    <section className="card">
      <div className="card-title">
        <h3>{t.timeline}</h3>
        <span className="muted mono">
          {hover
            ? `${hover.station.toUpperCase()} · ${time(hover.airedAt)} · ${hover.brand ?? t.ad} · ${sectorName(hover.sector ?? 'other')} · ${formatTime(hover.durationMs)}`
            : t.hoverHint}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="timeline" role="img" aria-label={t.timeline}>
        {stations.map((st, r) => (
          <g key={st}>
            <line x1={LEFT} x2={W - 10} y1={r * ROW + ROW / 2} y2={r * ROW + ROW / 2} className="grid" />
            <text x={0} y={r * ROW + ROW / 2 + 4} className="label">
              {st.toUpperCase()}
            </text>
          </g>
        ))}
        {ticks.map((tk) => (
          <text key={tk} x={x(tk)} y={H - 6} className="label" textAnchor="middle">
            {new Date(tk).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: PARIS })}
          </text>
        ))}
        {data.timeline.map((a) => {
          const r = stations.indexOf(a.station)
          const start = new Date(a.airedAt).getTime()
          const width = Math.max(4, x(start + a.durationMs) - x(start) - 2)
          return (
            <rect
              key={a.id}
              x={x(start)}
              y={r * ROW + 7}
              width={width}
              height={ROW - 14}
              rx={4}
              fill={sectorColor(a.sector)}
              className={hover?.id === a.id ? 'mark active' : 'mark'}
              onMouseEnter={() => setHover(a)}
              onMouseLeave={() => setHover(null)}
            >
              <title>{`${a.brand ?? t.ad} — ${a.station.toUpperCase()} ${time(a.airedAt)}`}</title>
            </rect>
          )
        })}
      </svg>
      <div className="legend">
        {sectors.map((s) => (
          <span key={s}>
            <i style={{ background: sectorColor(s) }} aria-hidden /> {sectorName(s)}
          </span>
        ))}
      </div>
    </section>
  )
}
