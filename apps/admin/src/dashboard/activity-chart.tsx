import { useId, useState } from 'react'

export interface Series {
  key: string
  label: string
  /** One count per week, oldest first. */
  values: number[]
  /** Which of the chart's colours, in their fixed order. */
  slot: 1 | 2 | 3
}

const short = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })

/** Round numbers for the scale: 1, 2 or 5 times a power of ten, about four steps high. */
export function niceTop(max: number): { top: number; step: number } {
  if (max <= 0) return { top: 4, step: 1 }
  const rough = max / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 5, 10].map((each) => each * power).find((each) => each >= rough) ?? power * 10
  const whole = Math.max(1, Math.round(step))
  return { top: Math.ceil(max / whole) * whole, step: whole }
}

/**
 * Bars for each week, one per series side by side, on one scale. Hovering or focusing a week names
 * its numbers; the legend gives each series' total, and the table shows every number, for anyone who
 * can't tell the colours apart or would rather read figures.
 */
export function ActivityChart({
  title,
  weeks,
  series,
  note,
}: {
  title: string
  weeks: Date[]
  series: Series[]
  /** Said under the chart, such as when only the newest part of a long list was read. */
  note?: string | undefined
}) {
  const id = useId()
  const [asTable, setAsTable] = useState(false)
  const [hovered, setHovered] = useState<number | null>(null)
  const max = Math.max(0, ...series.flatMap((each) => each.values))
  const { top, step } = niceTop(max)
  const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, index) => index * step)
  const describe = (week: number) =>
    series.map((each) => `${each.label}: ${each.values[week] ?? 0}`).join(', ')
  const swatch = (slot: Series['slot']) => ({ background: `var(--of-series-${slot})` })

  return (
    <section aria-labelledby={`${id}-title`} className="card h-full bg-base-100">
      <div className="card-body gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id={`${id}-title`} className="card-title text-base">
              {title}
            </h2>
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-label="Totals">
              {series.map((each) => (
                <li key={each.key} className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-sm"
                    style={swatch(each.slot)}
                  />
                  <span className="opacity-70">{each.label}</span>
                  <span className="font-semibold tabular-nums">
                    {each.values.reduce((sum, value) => sum + value, 0).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <fieldset className="join">
            <legend className="sr-only">Show as</legend>
            <button
              type="button"
              className={`btn join-item btn-xs ${asTable ? 'btn-ghost' : 'btn-active'}`}
              aria-pressed={!asTable}
              onClick={() => setAsTable(false)}
            >
              Chart
            </button>
            <button
              type="button"
              className={`btn join-item btn-xs ${asTable ? 'btn-active' : 'btn-ghost'}`}
              aria-pressed={asTable}
              onClick={() => setAsTable(true)}
            >
              Table
            </button>
          </fieldset>
        </div>

        {asTable ? (
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <caption className="sr-only">{title}, by week</caption>
              <thead>
                <tr>
                  <th scope="col">Week of</th>
                  {series.map((each) => (
                    <th key={each.key} scope="col" className="text-end">
                      {each.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeks.map((week, index) => (
                  <tr key={week.toISOString()}>
                    <th scope="row" className="font-normal">
                      {short.format(week)}
                    </th>
                    {series.map((each) => (
                      <td key={each.key} className="text-end tabular-nums">
                        {each.values[index] ?? 0}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <figure className="m-0 flex gap-2" aria-label={`${title}, by week`}>
            <div aria-hidden="true" className="relative h-56 w-7 shrink-0">
              <div className="absolute inset-x-0 top-3 bottom-6">
                {ticks.map((tick) => (
                  <span
                    key={tick}
                    className="absolute end-0 translate-y-1/2 text-[0.6875rem] tabular-nums opacity-55"
                    style={{ bottom: `${(tick / top) * 100}%` }}
                  >
                    {tick}
                  </span>
                ))}
              </div>
            </div>
            <div className="relative h-56 flex-1">
              {/* The scale's lines, faint, behind the bars. */}
              <div aria-hidden="true" className="absolute inset-x-0 top-3 bottom-6">
                {ticks.map((tick) => (
                  <span
                    key={tick}
                    className={`absolute inset-x-0 border-t ${
                      tick === 0 ? 'border-base-content/25' : 'border-dashed border-base-content/8'
                    }`}
                    style={{ bottom: `${(tick / top) * 100}%` }}
                  />
                ))}
              </div>
              <div className="absolute inset-0 flex">
                {weeks.map((week, index) => (
                  <WeekColumn
                    key={week.toISOString()}
                    label={short.format(week)}
                    description={`Week of ${short.format(week)}: ${describe(index)}`}
                    series={series}
                    index={index}
                    top={top}
                    hovered={hovered === index}
                    tipToStart={index >= weeks.length / 2}
                    hideLabelOnPhone={index % 2 === 1 && index !== weeks.length - 1}
                    onHover={(on) => setHovered(on ? index : null)}
                  />
                ))}
              </div>
            </div>
          </figure>
        )}
        {note ? <p className="text-xs opacity-60">{note}</p> : null}
      </div>
    </section>
  )
}

/** One week: its bars, its date beneath, and its numbers above while hovered or focused. */
function WeekColumn({
  label,
  description,
  series,
  index,
  top,
  hovered,
  tipToStart,
  hideLabelOnPhone,
  onHover,
}: {
  label: string
  description: string
  series: Series[]
  index: number
  top: number
  hovered: boolean
  tipToStart: boolean
  hideLabelOnPhone: boolean
  onHover: (on: boolean) => void
}) {
  return (
    // A button, so a keyboard can reach each week and hear its numbers, as hovering shows them.
    <button
      type="button"
      aria-label={description}
      className="group relative flex flex-1 cursor-default flex-col outline-none"
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
    >
      <span
        className={`mt-3 mb-6 flex flex-1 items-end justify-center gap-[2px] rounded-t-md transition-colors group-focus-visible:outline-2 group-focus-visible:outline-primary ${
          hovered ? 'bg-base-content/5' : ''
        }`}
      >
        {series.map((each) => {
          const value = each.values[index] ?? 0
          return (
            <span
              key={each.key}
              className="activity-bar w-[min(0.75rem,22%)] rounded-t-[4px]"
              style={{
                height: value === 0 ? 0 : `max(2px, ${(value / top) * 100}%)`,
                background: `var(--of-series-${each.slot})`,
              }}
            />
          )
        })}
      </span>
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 bottom-0 h-6 pt-1.5 text-center text-[0.6875rem] whitespace-nowrap opacity-55 ${
          hideLabelOnPhone ? 'max-sm:invisible' : ''
        }`}
      >
        {label}
      </span>
      {hovered ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-[calc(100%-1rem)] z-10 flex w-max flex-col gap-0.5 rounded-lg border border-[var(--of-hairline)] bg-base-100 px-3 py-2 text-start text-xs shadow-lg ${
            tipToStart ? 'end-1/2' : 'start-1/2'
          }`}
        >
          <span className="mb-1 font-semibold">Week of {label}</span>
          {series.map((each) => (
            <span key={each.key} className="flex items-center gap-2">
              <span
                className="size-2 rounded-sm"
                style={{ background: `var(--of-series-${each.slot})` }}
              />
              <span className="opacity-70">{each.label}</span>
              <span className="ms-auto ps-3 font-semibold tabular-nums">
                {each.values[index] ?? 0}
              </span>
            </span>
          ))}
        </span>
      ) : null}
    </button>
  )
}
