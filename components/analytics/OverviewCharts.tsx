import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EstimateSubgroup, type Estimate } from '../../types';
import { I } from './art';
import { formatRub } from './format';
import { groupTrend, trendDate, trendIntervals } from './overviewTrend';

interface ChartProps {
  rows: Estimate[];
  category: string;
  sectionLabel: (id: string) => string;
}

interface TrendProps extends ChartProps {
  prev: Estimate[];
  start: Date;
  end: Date;
  clear: () => void;
}

function trendScale(values: number[]) {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const peak = Math.max(max, -min);
  const unit = peak >= 1e9 ? 1e9 : peak >= 1e6 ? 1e6 : peak >= 1000 ? 1000 : 1;
  const suffix = unit === 1e9 ? ' млрд' : unit === 1e6 ? ' млн' : unit === 1000 ? ' тыс.' : ' ₽';
  const factor = peak / unit < 6 ? 2 : 1;
  const division = Math.ceil((max - min + 1) / unit / 4 * factor) / factor;
  const low = Math.floor(min / unit / division);
  const high = Math.max(0, Math.ceil(max / unit / division), low + 4);
  const ticks = Array.from({ length: high - low + 1 }, (_, i) => {
    const value = (low + i) * division;
    return { value: value * unit, text: value ? value.toLocaleString('ru-RU') + suffix : '0' };
  });
  return { ticks, floor: low * division * unit, ceiling: high * division * unit };
}

export const Trend: React.FC<TrendProps> = ({ rows, prev, start, end, category, clear, sectionLabel }) => {
  const [interval, setIntervalDays] = useState(7);
  const [hot, setHot] = useState<number | null>(null);
  const [width, setWidth] = useState(720);
  const box = useRef<HTMLDivElement>(null);
  const areaId = useId();
  useLayoutEffect(() => {
    if (!box.current) return;
    const resize = new ResizeObserver(([entry]) => setWidth(Math.max(180, Math.round(entry.contentRect.width))));
    resize.observe(box.current);
    return () => resize.disconnect();
  }, []);

  const { first, last, steps, step, ends } = trendIntervals(start, end, interval);
  const count = ends.length;
  const now = useMemo(() => groupTrend(rows, last, count, step, category), [rows, last, count, step, category]);
  const before = useMemo(() => groupTrend(prev, first - 1, count, step, category), [prev, first, count, step, category]);
  const sparse = rows.length <= 4 || count === 1;
  const showPrev = prev.length > 0 && !sparse;
  const { ticks, floor, ceiling } = trendScale(showPrev ? [...now, ...before] : now);
  const height = width < 460 ? 192 : 201;
  const left = Math.max(width < 460 ? 50 : 56, ...ticks.map(tick => tick.text.length * 7));
  const right = width - 16;
  const base = height - 28;
  const top = 12;
  const pitch = (right - left) / (sparse ? count : count - 1);
  const x = (i: number) => left + pitch * (i + (sparse ? 0.5 : 0));
  const y = (value: number) => base - (value - floor) / (ceiling - floor) * (base - top);
  const points = (values: number[]) => values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  const stride = Math.max(Math.ceil(count / (width < 355 ? 3 : width < 500 ? 4 : 8)), Math.ceil(65 / pitch));
  const index = hot !== null && hot < count ? hot : null;
  const barWidth = Math.min(18, pitch * 0.8);
  const labelWidth = Math.max(95, ...now.map(v => formatRub(v).length * 8));
  const labelX = (i: number) => Math.min(width - labelWidth / 2, Math.max(x(i), left + labelWidth / 2));
  const enoughRoom = sparse && width >= 510 && now.every((v, i) =>
    !v || !now.slice(0, i).some((other, j) => other && labelX(i) - labelX(j) < labelWidth));
  const selectIndex = (i: number) => setHot(Math.max(0, Math.min(count - 1, i)));

  return (
    <section className="chart panel">
      <div className="row">
        <h2 className="min-w-0">
          {category ? (
            <button type="button" className="focus max-w-full" onClick={clear} title="Сбросить фильтр раздела">
              <span className="truncate">{sectionLabel(category)}</span><I n="close" />
            </button>
          ) : 'Динамика смет'}
        </h2>
        {steps.length > 1 && (
          <select aria-label="Шаг графика" value={step} onChange={event => setIntervalDays(Number(event.target.value))}>
            {steps.map(size => (
              <option value={size} key={size}>
                {size === 7 ? 'По неделям' : size === 1 ? 'По дням' : `Шаг ${size} дн.`}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="key flex-wrap">
        <span>{sparse ? 'Сумма за интервал' : 'Выбранный период'}</span>
        {showPrev && <span>Предыдущий период</span>}
      </div>
      <div className="plot" ref={box}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Суммы смет по датам окончания интервала"
          tabIndex={0}
          onKeyDown={event => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              selectIndex((index ?? -1) + (event.key === 'ArrowLeft' ? -1 : 1));
            }
            if (event.key === 'Escape') setHot(null);
          }}
          onBlur={() => setHot(null)}
          onPointerLeave={() => setHot(null)}
          onPointerMove={event => selectIndex(Math.round((event.clientX - event.currentTarget.getBoundingClientRect().left - x(0)) / pitch))}
        >
          <defs>
            <linearGradient id={areaId} x2="0" y2="1">
              <stop stopColor="#ff484e" stopOpacity=".29" />
              <stop offset="1" stopColor="#ff484e" stopOpacity=".012" />
            </linearGradient>
          </defs>
          {ticks.map(tick => (
            <g key={tick.value} transform={`translate(0 ${y(tick.value)})`}>
              <line x1={left} x2={right} stroke="#334051" strokeDasharray={tick.value ? '3 4' : undefined} />
              <text y="4">{tick.text}</text>
            </g>
          ))}
          {ends.map((day, i) => i % stride === 0 && (
            <text key={day} x={x(i)} y={height - 3} textAnchor={i === 0 ? 'start' : x(i) > width - 32 ? 'end' : 'middle'}>
              {trendDate(day)}
            </text>
          ))}
          {showPrev && (
            <polyline points={points(before)} stroke="#8393ac" strokeWidth="1.8" strokeDasharray="6 6" fill="none" strokeLinejoin="round" />
          )}
          {sparse ? now.map((v, i) => (
            <g key={i}>
              <rect x={x(i) - barWidth / 2} width={barWidth} y={Math.min(y(0), y(v))} height={Math.abs(y(0) - y(v))} fill="var(--red)" rx="2" />
              {enoughRoom && v > 0 && <text textAnchor="middle" x={labelX(i)} y={y(v) - 9}>{formatRub(v)}</text>}
            </g>
          )) : (
            <>
              <polygon points={`${x(0)},${y(0)} ${points(now)} ${x(count - 1)},${y(0)}`} fill={`url(#${areaId})`} />
              <polyline points={points(now)} stroke="var(--red)" strokeWidth="2.8" fill="none" strokeLinejoin="round" strokeLinecap="round" />
            </>
          )}
          {index !== null && <line x1={x(index)} x2={x(index)} y1={top} y2={base} stroke="#78879d" strokeDasharray="3 3" />}
          {(!sparse || index !== null) && (
            <circle cx={x(index ?? count - 1)} cy={y(now[index ?? count - 1])} r="4.5" stroke="#ffcece" strokeWidth="1.6" fill="var(--red)" />
          )}
        </svg>
        {index !== null && (
          <div className="tooltip" aria-live="polite" style={{ left: Math.max(0, Math.min(width - 208, x(index) + 10)) }}>
            <b>{trendDate(Math.max(first, ends[index] - step + 1))}{step > 1 && ' – ' + trendDate(ends[index])}</b>
            <div className="row">Сумма <strong>{formatRub(now[index])}</strong></div>
            {showPrev && <div className="row">Ранее <strong>{formatRub(before[index])}</strong></div>}
          </div>
        )}
      </div>
    </section>
  );
};

interface StructureProps extends ChartProps {
  setCategory: (id: string) => void;
  open: () => void;
}

const colors = ['#ff5457', '#ffa078', '#8db8ef', '#cedbea', '#667e9b'];

function structureTotals(rows: Estimate[]) {
  const totals = new Map<string, number>();
  let works = 0;
  let materials = 0;
  for (const row of rows) {
    for (const item of row.items) {
      totals.set(item.category, (totals.get(item.category) ?? 0) + item.total);
      if (item.subgroup === EstimateSubgroup.WORKS) works += item.total;
      if (item.subgroup === EstimateSubgroup.MATERIALS) materials += item.total;
    }
  }
  const sections = Array.from(totals).filter(([, value]) => value !== 0).sort((a, b) => b[1] - a[1]);
  const positiveTotal = sections.reduce((sum, [, value]) => sum + Math.max(0, value), 0);
  let offset = 0;
  const parts = sections.map(([id, value], i) => {
    const pct = value > 0 ? value / positiveTotal * 100 : 0;
    const color = colors[i] ?? `hsl(${(i * 137) % 360} 42% 68%)`;
    const part = { id, value, pct, color, offset };
    offset += pct;
    return part;
  });
  return { parts, works, materials };
}

export const Structure: React.FC<StructureProps> = ({ rows, category, setCategory, open, sectionLabel }) => {
  const [hover, setHover] = useState('');
  const { parts, works, materials } = useMemo(() => structureTotals(rows), [rows]);
  const pick = (id: string) => setCategory(category === id ? '' : id);
  const current = parts.find(part => part.id === (hover || category)) ?? parts[0];
  const hasCredits = parts.some(part => part.value < 0);
  return (
    <section className="panel structure">
      <div className="row">
        <h2>Структура затрат</h2>
        <button type="button" className="link" onClick={open}>По сметам <I n="next" s={14} /></button>
      </div>
      {current ? (
        <div className="ringbody">
          {!hasCredits && (
            <div className="donut">
              <svg viewBox="0 0 180 180" aria-hidden="true" onPointerLeave={() => setHover('')}>
                {parts.map(part => (
                  <circle
                    key={part.id}
                    transform="rotate(-90 90 90)"
                    cx="90"
                    cy="90"
                    r="78"
                    fill="none"
                    pathLength="100"
                    stroke={part.color}
                    strokeWidth={part === current ? 16 : 12}
                    strokeDasharray={`${part.pct - Math.min(0.75, part.pct / 4)} 100`}
                    strokeDashoffset={-part.offset}
                    onPointerEnter={() => setHover(part.id)}
                    onClick={() => pick(part.id)}
                  />
                ))}
              </svg>
              <div>
                <strong>{current.pct.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%</strong>
                <span className="max-w-[68%] truncate">{sectionLabel(current.id)}</span>
              </div>
            </div>
          )}
          <div className="ranking min-w-0 max-h-56 overflow-y-auto">
            {parts.map(part => (
              <button
                key={part.id}
                type="button"
                className="row"
                title={sectionLabel(part.id)}
                aria-pressed={category === part.id}
                onPointerEnter={() => setHover(part.id)}
                onPointerLeave={() => setHover('')}
                onFocus={() => setHover(part.id)}
                onBlur={() => setHover('')}
                onClick={() => pick(part.id)}
              >
                <span className="min-w-0">
                  <i className="shrink-0" style={{ background: part.color }} />
                  <span className="truncate !block">{sectionLabel(part.id)}</span>
                </span>
                <b>{formatRub(part.value)}</b>
              </button>
            ))}
          </div>
        </div>
      ) : <div className="empty">Нет затрат за выбранный период</div>}
      <div className="foot flex-wrap">
        <span>Работы <b>{formatRub(works)}</b></span>
        <span>Материалы <b>{formatRub(materials)}</b></span>
      </div>
    </section>
  );
};
