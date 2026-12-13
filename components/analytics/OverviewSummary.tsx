import React, { useState } from 'react';
import type { Estimate } from '../../types';
import { formatLocalDateRu } from '../../services/calendarDate';
import { Dialog } from './Dialog';
import { I } from './art';
import { formatRub } from './format';

interface Props {
  rows: Estimate[];
  listOpen: boolean;
  setListOpen: (open: boolean) => void;
  total: number;
  previous: number;
  averagePrice: number | null;
  workShare: number | null;
  onOpenEstimate?: (id: string) => void;
}

export const OverviewSummary: React.FC<Props> = ({
  rows,
  listOpen,
  setListOpen,
  total,
  previous,
  averagePrice,
  workShare,
  onOpenEstimate,
}) => {
  const [info, setInfo] = useState(false);
  const [query, setQuery] = useState('');
  const delta = previous ? Math.round(((total - previous) / previous) * 100) : null;
  const metrics = [
    ['doc', 'Смет за период', rows.length],
    ['money', 'Средняя смета', formatRub(total / rows.length)],
    ['ruler', 'Средняя цена за м²', averagePrice === null ? '—' : formatRub(averagePrice)],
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
        {Math.round(total).toLocaleString('ru-RU')} <span>₽</span>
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
          <button className="row" key={label} onClick={showList}>
            <span>
              <I n={icon} />
              {label}
            </span>
            <strong>{value}</strong>
          </button>
        ))}
      </div>
      {(listOpen || info) && (
        <Dialog
          close={() => {
            setListOpen(false);
            setInfo(false);
            setQuery('');
          }}
        >
          {info ? (
            <>
              <h2>Показатели за период</h2>
              <p>Оборот складывается из итогов последних версий неархивных смет. Платежи в расчёт не входят.</p>
              <p>Для средней цены за м² берём цену за метр каждой сметы с указанной площадью.</p>
              <p>
                Доля работ в каждой смете равна стоимости работ, делённой на сумму работ и материалов. Затем
                рассчитываем среднее по сметам.
              </p>
              {!!previous && <p>Оборот за предыдущий период · {formatRub(previous)}</p>}
            </>
          ) : (
            <>
              <h2>Сметы за период</h2>
              <input
                aria-label="Поиск по сметам"
                placeholder="Номер или клиент"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div>
                {rows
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
                        {e.area > 0 && (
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
