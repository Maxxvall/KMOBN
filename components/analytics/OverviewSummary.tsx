import React, { useState } from 'react';
import type { Estimate } from '../../types';
import { formatLocalDateRu } from '../../services/calendarDate';
import { formatSqmProjectCount, type SqmBaseGroupStats } from '../../services/sqmAnalytics';
import { Dialog } from './Dialog';
import { I } from './art';
import { formatRub } from './format';

interface Props {
  rows: Estimate[];
  listOpen: boolean;
  setListOpen: (open: boolean) => void;
  total: number;
  previous: number;
  warmShell: SqmBaseGroupStats | null;
  workShare: number | null;
  onOpenEstimate?: (id: string) => void;
}

export const OverviewSummary: React.FC<Props> = ({
  rows,
  listOpen,
  setListOpen,
  total,
  previous,
  warmShell,
  workShare,
  onOpenEstimate,
}) => {
  const [info, setInfo] = useState(false);
  const [showWarmShell, setShowWarmShell] = useState(false);
  const [query, setQuery] = useState('');
  const delta = previous && rows.length ? Math.round(((total - previous) / previous) * 100) : null;
  const metrics = [
    ['doc', 'Смет за период', rows.length],
    ['money', 'Средняя смета', rows.length ? formatRub(total / rows.length) : '—'],
    ['ruler', 'Дома · тёплый контур', warmShell?.client ? formatRub(warmShell.client.median) + '/м²' : '—'],
    ['tools', 'Средняя доля работ', workShare === null ? '—' : `${workShare}%`],
  ] as const;
  const showList = () => {
    setQuery('');
    setListOpen(true);
  };
  return (
    <section className="panel summary">
      <div className="row">
        <h2>Оборот по сметам</h2>
        <button className="muted" aria-label="О показателях" onClick={() => setInfo(true)}>
          <I n="info" s={18} />
        </button>
      </div>
      <div className="mainvalue">
        {rows.length ? <>{Math.round(total).toLocaleString('ru-RU')} <span>₽</span></> : '—'}
      </div>
      <div className="delta">
        {delta === null ? (
          'Нет данных для сравнения'
        ) : (
          <>
            <b className={delta > 0 ? 'positive' : delta < 0 ? 'more' : ''}>
              {delta > 0 ? '+' : ''}
              {delta}%
            </b>
            к предыдущему периоду
          </>
        )}
      </div>
      <div className="kpi">
        {metrics.map(([icon, label, value]) => (
          <button className="row" key={label} onClick={icon === 'ruler' ? () => setShowWarmShell(true) : showList}>
            <span>
              <I n={icon} />
              {icon === 'ruler' ? (
                <span className="!block text-left leading-tight">{label}
                  <small className="block text-xs">Согласовано · {formatSqmProjectCount(warmShell?.entries.length ?? 0)}</small>
                </span>
              ) : label}
            </span>
            <strong>{value}</strong>
          </button>
        ))}
      </div>
      {(listOpen || info || showWarmShell) && (
        <Dialog
          close={() => {
            setListOpen(false);
            setInfo(false);
            setShowWarmShell(false);
            setQuery('');
          }}
        >
          {info ? (
            <>
              <h2>Показатели за период</h2>
              <p>Оборот складывается из итогов последних версий неархивных смет. Платежи в расчёт не входят.</p>
              <p>Цена за м² относится только к согласованным типовым домам: тёплый контур без дополнений. Показываем медиану по проектам одного региона, для одного дома его цену.</p>
              <p>
                Доля работ в каждой смете равна стоимости работ, делённой на сумму работ и материалов. Затем
                рассчитываем среднее по сметам.
              </p>
              {!!previous && <p>Оборот за предыдущий период · {formatRub(previous)}</p>}
            </>
          ) : (
            <>
              <h2>{showWarmShell ? 'Тёплый контур · без дополнений' : 'Сметы за период'}</h2>
              {showWarmShell && <p>{warmShell?.client
                ? (warmShell.client.count === 1 ? 'Только один дом. Для сравнения пока мало данных.' : 'Медиана цены за м² по согласованным типовым домам.')
                : 'Нет сопоставимой выборки. Проверьте статус, комплектацию и регион в разделе «Стоимость м² по комплектациям».'}</p>}
              <input
                aria-label="Поиск по сметам"
                placeholder="Номер или клиент"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div>
                {(showWarmShell ? warmShell?.entries ?? [] : rows)
                  .filter((e) =>
                    `${e.client} ${e.estimateNumber}`.toLowerCase().includes(query.trim().toLowerCase()),
                  )
                  .map((e) => (
                    <button
                      key={e.id}
                      className="row record"
                      disabled={!onOpenEstimate}
                      onClick={() => onOpenEstimate?.(e.id)}
                    >
                      <span>
                        {e.client}
                        <small>
                          {e.estimateNumber} · {formatLocalDateRu(e.date)}
                        </small>
                      </span>
                      <span>
                        {formatRub(e.total)}
                        {e.area > 0 && e.total > 0 && (
                          <small>
                            {e.area} м² · {formatRub(e.total / e.area)}/м²
                          </small>
                        )}
                      </span>
                    </button>
                  ))}
                <p className="noresults">Ничего не найдено</p>
              </div>
            </>
          )}
        </Dialog>
      )}
    </section>
  );
};
