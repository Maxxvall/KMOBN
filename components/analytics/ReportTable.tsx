import React, { useState } from 'react';
import { I } from './art';
import { formatRub } from './format';

type Cell = number | string | undefined | null;
type Column = [title: string, type?: 'price' | 'rub' | 'diff' | 'pct'];
interface TableProps {
  columns: Column[];
  rows: { id: string; cells: Cell[] }[];
  onSelect?: (id: string) => void;
}

const display = (cell: Cell, kind: Column[1]) => {
  if (cell == null) return '—';
  if (typeof cell !== 'number') return cell;
  const sign = cell > 0 ? '+' : '';
  if (kind === 'pct') return `${sign}${cell}%`;
  if (kind === 'diff') return sign + formatRub(cell);
  if (kind === 'price') return cell.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
  if (kind === 'rub') return formatRub(cell);
  return cell.toLocaleString('ru-RU', { maximumFractionDigits: 6 });
};

export const ReportTable: React.FC<TableProps> = ({ rows, columns, onSelect }) => {
  const [sort, setSort] = useState<{ index: number; direction: number }>();
  const [limit, setLimit] = useState(100);
  const diffIndex = columns.findIndex(([, kind]) => kind === 'diff');
  const largest = onSelect && rows.reduce((max, row) => Math.max(max, Math.abs(Number(row.cells[diffIndex]))), 0);
  const sorted = sort
    ? rows.slice().sort((a, b) => {
        const x = a.cells[sort.index],
          y = b.cells[sort.index];
        if (x == null || y == null) return Number(x == null) - Number(y == null);
        return (
          sort.direction *
          (typeof x === 'number' && typeof y === 'number'
            ? x - y
            : String(x).localeCompare(String(y), 'ru', { numeric: true }))
        );
      })
    : rows;
  if (!rows.length) return <div className="empty">Нет подходящих позиций</div>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {columns.map(([title], index) => (
              <th
                key={index}
                aria-sort={sort?.index === index ? (sort.direction === 1 ? 'ascending' : 'descending') : undefined}
              >
                <button onClick={() => setSort({ index, direction: sort?.index === index ? -sort.direction : 1 })}>
                  {title}
                  {sort?.index === index && (sort.direction === 1 ? ' ↑' : ' ↓')}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.slice(0, limit).map(({ id, cells }) => (
            <tr key={id}>
              {columns.map(([, kind], i) => {
                const value = cells[i];
                const amount = kind === 'diff' ? Number(value) : 0;
                return (
                  <td key={i} className={amount > 0 ? 'more' : amount < 0 ? 'less' : undefined}>
                    {kind === 'diff' && !!largest && (
                      <span className="inlineBar">
                        <i
                          style={{
                            width: Math.abs(amount / largest) * 100 + '%',
                            background: amount > 0 ? 'var(--red)' : '#8db8ef',
                          }}
                        />
                      </span>
                    )}
                    {i === 0 && onSelect ? (
                      <button onClick={() => onSelect(id)}>
                        {value}
                        <I n="next" s={13} />
                      </button>
                    ) : (
                      display(value, kind)
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {limit < rows.length && (
        <button className="box" onClick={() => setLimit(limit + 100)}>
          Показать ещё · {limit} из {rows.length}
        </button>
      )}
    </div>
  );
};

export const Metrics: React.FC<{ pairs: [string, Cell][] }> = ({ pairs }) => (
  <div className="panel tiles">
    {pairs.map(([label, value], index) => (
      <div key={index}>
        {label}
        <strong>{value}</strong>
      </div>
    ))}
  </div>
);

export const ExportButtons: React.FC<{ disabled: boolean; save: (type: 'csv' | 'xlsx') => void }> = ({
  disabled,
  save,
}) => (
  <div className="controls">
    <button disabled={disabled} className="box" onClick={() => save('csv')}>
      <I n="download" />
      CSV
    </button>
    <button disabled={disabled} className="box" onClick={() => save('xlsx')}>
      Excel
    </button>
  </div>
);
