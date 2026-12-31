// Calm forecast chart (FR-20, SDD 5.12.2): a 2 px navy line with a soft light-navy 80% band,
// recent actuals as a thin dashed warm-grey line (forecast and actuals differ by line style,
// NFR-10), solid hairline grid. Hover or arrow keys show a crosshair and a tooltip. Uncertain
// forecasts get a hatched band (Figure 42). Every value is also in the table view.
import { compareText } from '@venzini/contracts';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  formatDayLong,
  formatDayShort,
  formatLitres,
  formatNumber,
  isTomorrow,
} from '@/lib/format';
import { cn } from '@/lib/utils';
import { linear, niceTicks } from './scale';

export interface BandPoint {
  date: string;
  value: number;
  low: number;
  high: number;
}

export interface ChartProps {
  /** Accessible name, e.g. "7-day forecast, Harbor Road, Diesel". */
  label: string;
  forecast: BandPoint[];
  actuals?: Actuals;
  uncertain?: boolean;
  /** Shared top of the axis (small multiples use the same scale). */
  yMax?: number;
  height?: number;
  /** Extra lines in the tooltip for a forecast day (confidence, uncertain share…). */
  details?: (date: string) => ReactNode;
  compact?: boolean;
}

const M = { top: 16, right: 28, bottom: 30, left: 58 };

/** The width of the box the chart is drawn in; 0 until it is measured. */
function useWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { box, width };
}

type Actuals = { date: string; value: number }[];

const highestOf = (forecast: BandPoint[], actuals: Actuals) =>
  Math.max(1, ...forecast.map((f) => f.high), ...actuals.map((a) => a.value));

/** Where each day and each number of litres stands in the drawing. */
interface Scale {
  dates: string[];
  ticks: number[];
  x: (date: string) => number;
  y: (litres: number) => number;
  right: number;
  bottom: number;
  /** Pixels between two days. */
  step: number;
}

function scaleOf(dates: string[], ticks: number[], width: number, height: number): Scale {
  const innerW = Math.max(0, width - M.left - M.right);
  const right = M.left + innerW;
  const bottom = height - M.bottom;
  const xOf = linear(0, dates.length - 1, M.left, right);
  return {
    dates,
    ticks,
    x: (date) => xOf(dates.indexOf(date)),
    y: linear(0, ticks[ticks.length - 1]!, bottom, M.top),
    right,
    bottom,
    step: dates.length > 1 ? innerW / (dates.length - 1) : innerW,
  };
}

const pathOf = ({ x, y }: Scale, points: Actuals) =>
  points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join('');

/** The outline of the 80% band: along the high values, and back along the low ones. */
function bandPath(scale: Scale, forecast: BandPoint[]): string {
  const high = pathOf(
    scale,
    forecast.map((p) => ({ date: p.date, value: p.high })),
  );
  const back = [...forecast].reverse().map((p) => ({ date: p.date, value: p.low }));
  return `${high}${pathOf(scale, back).replace('M', 'L')}Z`;
}

export function LineBandChart({
  label,
  forecast,
  actuals = [],
  uncertain,
  yMax,
  height = 280,
  details,
  compact,
}: ChartProps) {
  const { box, width } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const hatchId = useId();

  const dates = [...new Set([...actuals, ...forecast].map((p) => p.date))].sort(compareText);
  const top = yMax ?? highestOf(forecast, actuals);
  const scale = scaleOf(dates, niceTicks(top, compact ? 3 : 4), width, height);
  const { x, step } = scale;
  const activeDate = active === null ? undefined : dates[active];

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const delta = e.key === 'ArrowRight' ? 1 : -1;
      setActive((a) =>
        Math.min(dates.length - 1, Math.max(0, (a ?? (delta > 0 ? -1 : dates.length)) + delta)),
      );
    } else if (e.key === 'Escape') setActive(null);
  };

  return (
    <div ref={box} className="relative w-full" style={{ height }}>
      {width > 0 ? (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${label}. Use the left and right arrow keys to read each day.`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
          onMouseLeave={() => setActive(null)}
          className="rounded-control focus-visible:outline-2 focus-visible:outline-focus"
        >
          <defs>
            <pattern
              id={hatchId}
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="6" height="6" fill="var(--vz-band)" />
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="var(--vz-navy-900)"
                strokeOpacity="0.22"
                strokeWidth="1.5"
              />
            </pattern>
          </defs>

          <Axes scale={scale} height={height} />
          <LastSalesDay scale={scale} forecast={forecast} actuals={actuals} />
          <Series
            scale={scale}
            forecast={forecast}
            actuals={actuals}
            hatch={uncertain ? `url(#${hatchId})` : undefined}
            activeDate={activeDate}
          />

          {/* Hit areas: a full column per day, bigger than the marks. */}
          {dates.map((d, i) => (
            <rect
              key={d}
              x={x(d) - step / 2}
              y={M.top}
              width={Math.max(step, 24)}
              height={scale.bottom - M.top}
              fill="transparent"
              onMouseEnter={() => setActive(i)}
            />
          ))}
        </svg>
      ) : null}

      {activeDate && width > 0 ? (
        <DayTooltip
          date={activeDate}
          left={Math.min(Math.max(x(activeDate) + 12, 0), width - 200)}
          forecast={forecast.find((f) => f.date === activeDate)}
          actual={actuals.find((a) => a.date === activeDate)}
          details={details}
        />
      ) : null}
    </div>
  );
}

/** Grid and y-axis (solid hairlines, tabular digits), and the days under the chart. */
function Axes({ scale, height }: { scale: Scale; height: number }) {
  const { dates, ticks, x, y, right } = scale;
  // Date labels need about 56 px each: show every n-th day so they never touch.
  const fitting = Math.max(1, Math.floor((right - M.left) / 56));
  const labelEvery = Math.max(1, Math.ceil(dates.length / fitting));
  return (
    <>
      {ticks.map((t) => (
        <g key={t}>
          <line
            x1={M.left}
            x2={right}
            y1={y(t)}
            y2={y(t)}
            stroke="var(--vz-line)"
            strokeWidth="1"
          />
          <text
            x={M.left - 10}
            y={y(t)}
            dy="0.32em"
            textAnchor="end"
            className="fill-muted text-caption tabular-nums"
          >
            {formatNumber(t)}
          </text>
        </g>
      ))}
      {dates.map((d, i) =>
        i % labelEvery === 0 ? (
          <text
            key={d}
            x={x(d)}
            y={height - 8}
            textAnchor="middle"
            className="fill-muted text-caption tabular-nums"
          >
            {formatDayShort(d)}
          </text>
        ) : null,
      )}
    </>
  );
}

interface SeriesProps {
  scale: Scale;
  forecast: BandPoint[];
  actuals: Actuals;
}

/** The last day with actual sales: "Today" only when the forecast starts tomorrow. */
function LastSalesDay({ scale, forecast, actuals }: SeriesProps) {
  const last = actuals.at(-1);
  if (!last || !forecast[0]) return null;
  const x = scale.x(last.date);
  return (
    <g>
      <line
        x1={x}
        x2={x}
        y1={M.top}
        y2={scale.bottom}
        stroke="var(--vz-line-strong)"
        strokeOpacity="0.5"
        strokeWidth="1"
      />
      <text x={x + 6} y={M.top + 10} className="fill-muted text-caption">
        {isTomorrow(forecast[0].date) ? 'Today' : 'Last sales'}
      </text>
    </g>
  );
}

/** The band, the two lines with their points, and the crosshair on the day being read. */
function Series({
  scale,
  forecast,
  actuals,
  hatch,
  activeDate,
}: SeriesProps & {
  /** The fill of an uncertain band. */
  hatch?: string;
  activeDate?: string;
}) {
  const { x, y } = scale;
  return (
    <>
      {forecast.length > 0 ? (
        <path
          d={bandPath(scale, forecast)}
          {...(hatch
            ? {
                fill: hatch,
                stroke: 'var(--vz-line-strong)',
                strokeDasharray: '4 3',
                strokeOpacity: 0.6,
              }
            : { fill: 'var(--vz-band)', stroke: 'none', strokeOpacity: 0 })}
        />
      ) : null}
      {actuals.length > 0 ? (
        <path
          d={pathOf(scale, actuals)}
          fill="none"
          stroke="var(--vz-muted)"
          strokeWidth="1.5"
          strokeDasharray="5 4"
          strokeLinecap="round"
        />
      ) : null}
      <path
        d={pathOf(scale, forecast)}
        fill="none"
        stroke="var(--vz-navy-900)"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {forecast.map((p) => (
        <circle
          key={p.date}
          cx={x(p.date)}
          cy={y(p.value)}
          r={p.date === activeDate ? 5.5 : 4}
          fill="var(--vz-navy-900)"
          stroke="var(--vz-panel)"
          strokeWidth="2"
        />
      ))}

      {/* Crosshair. */}
      {activeDate ? (
        <line
          x1={x(activeDate)}
          x2={x(activeDate)}
          y1={M.top}
          y2={scale.bottom}
          stroke="var(--vz-navy-900)"
          strokeOpacity="0.35"
          strokeWidth="1"
        />
      ) : null}
    </>
  );
}

/** What the day under the crosshair says; `left` keeps it inside the chart. */
function DayTooltip({
  date,
  left,
  forecast,
  actual,
  details,
}: {
  date: string;
  left: number;
  forecast?: BandPoint;
  actual?: Actuals[number];
  details: ChartProps['details'];
}) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute top-2 z-10 min-w-44 rounded-control border border-line bg-panel px-3 py-2 text-caption text-ink shadow-float animate-in fade-in-0 duration-150"
      style={{ left }}
    >
      <p className="font-semibold">{formatDayLong(date)}</p>
      {forecast ? (
        <>
          <p className="mt-1 flex justify-between gap-4 tabular-nums">
            <span className="text-muted">Forecast</span>
            <span className="font-semibold">{formatLitres(forecast.value)}</span>
          </p>
          <p className="flex justify-between gap-4 tabular-nums">
            <span className="text-muted">80% range</span>
            <span>
              {formatNumber(forecast.low)}–{formatNumber(forecast.high)} L
            </span>
          </p>
          {details?.(date)}
        </>
      ) : null}
      {actual ? (
        <p className={cn('flex justify-between gap-4 tabular-nums', forecast && 'mt-1')}>
          <span className="text-muted">Actual sales</span>
          <span className="font-semibold">{formatLitres(actual.value)}</span>
        </p>
      ) : null}
    </div>
  );
}

/** The chart's legend: words and line styles, never color alone. */
export function ChartLegend({
  actuals = true,
  uncertain = false,
}: {
  actuals?: boolean;
  uncertain?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-5 text-caption text-muted">
      <span className="flex items-center gap-2">
        <svg width="22" height="10" aria-hidden>
          <line
            x1="1"
            y1="5"
            x2="21"
            y2="5"
            stroke="var(--vz-navy-900)"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
        Forecast
      </span>
      <span className="flex items-center gap-2">
        <span
          aria-hidden
          className={cn(
            'inline-block h-3 w-5 rounded-[3px]',
            uncertain
              ? 'border border-dashed border-line-strong bg-navy-tint'
              : 'bg-navy-tint-strong',
          )}
        />
        80% range{uncertain ? ' (uncertain)' : ''}
      </span>
      {actuals ? (
        <span className="flex items-center gap-2">
          <svg width="22" height="10" aria-hidden>
            <line
              x1="1"
              y1="5"
              x2="21"
              y2="5"
              stroke="var(--vz-muted)"
              strokeWidth="1.5"
              strokeDasharray="5 4"
              strokeLinecap="round"
            />
          </svg>
          Actual sales
        </span>
      ) : null}
    </div>
  );
}
