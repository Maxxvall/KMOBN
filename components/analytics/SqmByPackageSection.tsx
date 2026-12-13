import React, { useMemo, useState } from 'react';
import type { Estimate, EstimateSqmAreaBase, HousePackageId } from '../../types';
import { formatLocalDateRu } from '../../services/calendarDate';
import {
  buildSqmAnalytics,
  createSqmFieldPatch,
  formatSqmProjectCount,
  NEEDS_CHECK_REASON_LABELS,
  SQM_AREA_BASE_LABELS,
  SQM_PACKAGE_LABELS,
  SQM_PACKAGE_ORDER,
  type SqmFieldPatch,
  type SqmFilters,
  type SqmNeedsCheckEntry,
  type SqmObjectType,
} from '../../services/sqmAnalytics';
import { House, I } from './art';
import { Dialog } from './Dialog';
import { formatRub as rub } from './format';

export interface SqmByPackageSectionProps {
  estimates: Estimate[];
  onUpdateSqmFields: (id: string, patch: SqmFieldPatch) => void;
  onOpenEstimate?: (id: string) => void;
  periodLabel?: string;
}

const OBJECT_TYPE_OPTIONS: Array<{ value: SqmObjectType; label: string }> = [
  { value: 'houses', label: 'Дома' },
  { value: 'baths', label: 'Бани' },
  { value: 'utility', label: 'Хозблоки' },
  { value: 'other', label: 'Прочее' },
];

const AREA_BASE_VALUES: EstimateSqmAreaBase[] = ['house', 'house-with-additions'];

const AreaBaseSelect: React.FC<{
  value?: EstimateSqmAreaBase;
  onSelect: (base: EstimateSqmAreaBase) => void;
}> = ({ value, onSelect }) => (
  <select aria-label="База площади" value={value ?? ''} onChange={event => {
    const base = AREA_BASE_VALUES.find(item => item === event.target.value);
    if (base) onSelect(base);
  }}>
    {!value && <option value="" disabled>Уточнить площадь</option>}
    {AREA_BASE_VALUES.map(base => <option key={base} value={base}>{SQM_AREA_BASE_LABELS[base]}</option>)}
  </select>
);

const PackageSelect: React.FC<{
  selected?: HousePackageId;
  hint?: HousePackageId;
  onSelect: (pkg: HousePackageId) => void;
}> = ({ selected, hint, onSelect }) => (
  <select aria-label="Комплектация" value={selected ?? ''} onChange={event => {
    const pkg = SQM_PACKAGE_ORDER.find(item => item === event.target.value);
    if (pkg) onSelect(pkg);
  }}>
    {!selected && <option value="" disabled>Выбрать комплектацию</option>}
    {SQM_PACKAGE_ORDER.map(pkg => (
      <option key={pkg} value={pkg}>{SQM_PACKAGE_LABELS[pkg]}{pkg === hint && ' (предложено)'}</option>
    ))}
  </select>
);

const ReviewAction: React.FC<{
  entry: SqmNeedsCheckEntry;
  onUpdate: SqmByPackageSectionProps['onUpdateSqmFields'];
}> = ({ entry, onUpdate }) => {
  if (entry.reason === 'no-area' || entry.reason === 'no-total') return <div>{NEEDS_CHECK_REASON_LABELS[entry.reason]}</div>;
  if (entry.reason === 'needs-area-base') {
    return <AreaBaseSelect onSelect={areaBase => onUpdate(entry.id, createSqmFieldPatch({ areaBase }))} />;
  }
  return (
    <PackageSelect
      hint={entry.completion.package}
      onSelect={pkg => onUpdate(entry.id, createSqmFieldPatch({ package: pkg }))}
    />
  );
};

const ProjectFilters: React.FC<{
  filters: SqmFilters;
  regions: string[];
  apply: (filters: SqmFilters) => void;
}> = ({ filters, regions, apply }) => {
  const [error, setError] = useState('');
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const areaMin = data.get('min') ? Number(data.get('min')) : undefined;
    const areaMax = data.get('max') ? Number(data.get('max')) : undefined;
    if (areaMin !== undefined && areaMax !== undefined && areaMin > areaMax) {
      setError('Верхняя граница меньше нижней');
      return;
    }
    const choice = data.get('region');
    const region = choice === 'none' ? null : options.find(name => choice === `region:${name}`);
    apply({ objectType: filters.objectType, region, areaMin, areaMax });
  };
  const selectedRegion = filters.region === undefined ? '' : filters.region === null ? 'none' : `region:${filters.region}`;
  const options = filters.region && !regions.includes(filters.region) ? [filters.region, ...regions] : regions;
  return (
    <form onSubmit={submit}>
      <h2>Отбор типовых проектов</h2>
      <label>Регион
        <select name="region" defaultValue={selectedRegion}>
          <option value="">Все регионы</option>
          <option value="none">Без региона</option>
          {options.map(region => <option key={region} value={`region:${region}`}>{region}</option>)}
        </select>
      </label>
      <div className="pair">
        <label>Площадь от, м²
          <input name="min" type="number" step="any" min="0" placeholder="0" defaultValue={filters.areaMin} />
        </label>
        <label>До, м²
          <input name="max" type="number" step="any" min="0" placeholder="Без ограничения" defaultValue={filters.areaMax} />
        </label>
      </div>
      <output>{error}</output>
      <div className="row">
        <button type="button" onClick={() => apply({ objectType: filters.objectType })}>Сбросить</button>
        <button type="submit" className="primary">Применить</button>
      </div>
    </form>
  );
};

type Panel = 'filters' | 'review' | 'help' | HousePackageId;

export const SqmByPackageSection: React.FC<SqmByPackageSectionProps> = ({
  estimates,
  onUpdateSqmFields,
  onOpenEstimate,
  periodLabel,
}) => {
  const [filters, setFilters] = useState<SqmFilters>({ objectType: 'houses' });
  const [panel, setPanel] = useState<Panel | null>(null);
  const { groups, needsCheck, regions } = useMemo(() => buildSqmAnalytics(estimates, filters), [estimates, filters]);
  const selected = panel && panel !== 'filters' && panel !== 'help' && panel !== 'review' ? groups[panel] : null;
  const empty = !SQM_PACKAGE_ORDER.some(pkg => groups[pkg].count);
  const hasBounds = filters.areaMin !== undefined || filters.areaMax !== undefined;
  const filtered = filters.region !== undefined || hasBounds;
  const regionLabel = filters.region === null ? 'Без региона' : filters.region ?? 'Все регионы';
  const preview = needsCheck.slice(0, 2);
  const onlyPackages = preview.every(entry => ['none', 'ambiguous', 'hint'].includes(entry.reason));
  const openEstimate = (id: string) => {
    setPanel(null);
    onOpenEstimate?.(id);
  };
  const estimateLink = (entry: { id: string; estimateNumber: string; client: string }) => {
    const label = `${entry.estimateNumber} · ${entry.client}`;
    return onOpenEstimate ? (
      <button type="button" className="link" onClick={() => openEstimate(entry.id)}>
        {label}<I n="up" />
      </button>
    ) : <b>{label}</b>;
  };

  return (
    <>
      <section className="panel sqm" aria-label="Стоимость м² по комплектациям">
        <div className="row">
          <h2>Стоимость м² по комплектациям</h2>
          <div className="controls">
            <select
              aria-label="Тип объекта"
              value={filters.objectType}
              onChange={event => {
                const option = OBJECT_TYPE_OPTIONS.find(item => item.value === event.target.value);
                if (option) setFilters({ ...filters, objectType: option.value });
              }}
            >
              {OBJECT_TYPE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <button
              type="button"
              aria-label="Регион и площадь"
              className={filtered ? 'box focus' : 'box'}
              onClick={() => setPanel('filters')}
            >
              <I n="filter" />
            </button>
          </div>
        </div>
        <div className="meta" title={periodLabel}>
          Типовые проекты · {regionLabel}
          {hasBounds && ` · ${filters.areaMin ?? 0}–${filters.areaMax ?? '∞'} м²`}
        </div>
        {empty && preview.length > 0 ? (
          <div className="queue">
            <p>{onlyPackages ? 'Чтобы рассчитать цену за м², укажите комплектацию.' : 'Уточните данные смет для расчёта цены за м².'}</p>
            {preview.map(entry => {
              const item = estimates.find(estimate => estimate.id === entry.id);
              const hint = entry.reason === 'hint' && entry.completion.package;
              return (
                <div className="row" key={entry.id}>
                  <button type="button" disabled={!onOpenEstimate} onClick={() => openEstimate(entry.id)}>
                    {entry.client}{item && item.area > 0 && Number.isFinite(item.area) && ` · ${item.area} м²`}
                    <small>{entry.estimateNumber}{item && item.total > 0 && Number.isFinite(item.total) && ` · ${rub(item.total)}`}</small>
                    {hint && <small>Предложено · {SQM_PACKAGE_LABELS[hint]}</small>}
                  </button>
                  <ReviewAction entry={entry} onUpdate={onUpdateSqmFields} />
                </div>
              );
            })}
          </div>
        ) : empty ? (
          <div className="empty">
            Нет данных для выбранных условий.
            {filtered && <button type="button" className="link" onClick={() => setFilters({ objectType: filters.objectType })}>Сбросить фильтры</button>}
          </div>
        ) : (
          <div className={filters.objectType === 'houses' ? 'stages' : 'stages without-houses'}>
            {SQM_PACKAGE_ORDER.map((pkg, index) => {
              const group = groups[pkg];
              const price = (group.house ?? group.houseWithAdditions)?.client?.median;
              return (
                <button type="button" key={pkg} className="stage" onClick={() => setPanel(pkg)} disabled={!group.count}>
                  {filters.objectType === 'houses' && <House level={index} />}
                  <span>{SQM_PACKAGE_LABELS[pkg]}</span>
                  <strong>{group.house && group.houseWithAdditions ? '2 базы' : price != null ? rub(price) : '—'}</strong>
                  <small>{group.count ? formatSqmProjectCount(group.count) : 'Нет данных'}</small>
                </button>
              );
            })}
          </div>
        )}
        <div className="foot">
          <button type="button" onClick={() => setPanel('help')}><I n="info" s={15} />Как считаем цену</button>
          {needsCheck.length ? (
            <button type="button" className="attention" onClick={() => setPanel('review')}>
              <I n="warning" s={16} />Проверить сметы · {needsCheck.length}<I n="next" s={14} />
            </button>
          ) : <span>Проверка не требуется</span>}
        </div>
      </section>
      {panel && (
        <Dialog close={() => setPanel(null)}>
          {panel === 'filters' && (
            <ProjectFilters
              filters={filters}
              regions={regions}
              apply={next => {
                setFilters(next);
                setPanel(null);
              }}
            />
          )}
          {panel === 'review' && (
            <div>
              <h2>Проверка смет</h2>
              {!needsCheck.length && <p>Все сметы проверены.</p>}
              {needsCheck.map(entry => {
                const hint = entry.reason === 'hint' && entry.completion.package;
                return (
                  <div className="record" key={entry.id}>
                    {estimateLink(entry)}
                    {entry.reason !== 'no-area' && entry.reason !== 'no-total' && <p>{NEEDS_CHECK_REASON_LABELS[entry.reason]}</p>}
                    {hint && (
                      <button
                        type="button"
                        className="box mb-2 !whitespace-normal"
                        onClick={() => onUpdateSqmFields(entry.id, createSqmFieldPatch({ package: hint }))}
                      >
                        Подтвердить «{SQM_PACKAGE_LABELS[hint]}»
                      </button>
                    )}
                    {entry.reason === 'ambiguous' && !!entry.completion.candidates?.length && (
                      <p>{entry.completion.candidates.map(pkg => SQM_PACKAGE_LABELS[pkg]).join(', ')}</p>
                    )}
                    <ReviewAction entry={entry} onUpdate={onUpdateSqmFields} />
                  </div>
                );
              })}
            </div>
          )}
          {selected && (
            <div>
              <h2>{SQM_PACKAGE_LABELS[selected.package]}</h2>
              {[selected.house, selected.houseWithAdditions].map(group => {
                if (!group?.client) return null;
                const { client, cost } = group;
                return (
                  <div key={group.areaBase}>
                    <p>Площадь {SQM_AREA_BASE_LABELS[group.areaBase]} · {formatSqmProjectCount(client.count)}</p>
                    <div className="row">
                      <b>{client.count > 1 ? 'Медиана' : 'Цена клиента'}</b><strong>{rub(client.median)}/м²</strong>
                    </div>
                    {client.count > 1 && (
                      <>
                        <p>Диапазон от {rub(client.min)} до {rub(client.max)}/м²</p>
                        <p>Среднее {rub(client.average)}/м²</p>
                      </>
                    )}
                    {cost && <p>Себестоимость по подтверждённому факту · {rub(cost.median)}/м² · {formatSqmProjectCount(cost.count)}</p>}
                    {group.entries.map(entry => (
                      <div className="record" key={entry.id}>
                        {estimateLink(entry)}
                        <p>
                          {formatLocalDateRu(entry.date)} · {entry.area} м² · {rub(entry.total)} · {rub(entry.clientPricePerSqm)}/м²
                          {entry.region && ` · ${entry.region}`}
                        </p>
                        {entry.costPerSqm != null && <p>Себестоимость · {rub(entry.costPerSqm)}/м²</p>}
                        <details>
                          <summary>{entry.completion.state === 'explicit' ? 'Из расчёта дома' : 'Комплектация подтверждена'} · Изменить</summary>
                          <label>Комплектация
                            <PackageSelect
                              selected={selected.package}
                              onSelect={pkg => onUpdateSqmFields(entry.id, createSqmFieldPatch({ package: pkg }))}
                            />
                          </label>
                          <label>База площади {entry.areaBaseConfirmed ? '(подтверждена)' : '(как указано)'}
                            <AreaBaseSelect
                              value={entry.areaBase}
                              onSelect={areaBase => onUpdateSqmFields(entry.id, createSqmFieldPatch({ areaBase }))}
                            />
                          </label>
                        </details>
                      </div>
                    ))}
                  </div>
                );
              })}
              {!selected.count && <p>В этой комплектации больше нет проектов.</p>}
            </div>
          )}
          {panel === 'help' && (
            <div>
              <h2>Цена за м²</h2>
              <p>Делим сумму каждой типовой сметы на её площадь. Для нескольких сопоставимых проектов показываем медиану, для одного — его цену.</p>
              <p>Площади с дополнениями и без них считаем отдельно. Себестоимость выводим только по подтверждённому факту.</p>
              <p>Это ориентиры по нашим сметам, а не гарантированная цена строительства.</p>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
};

export default SqmByPackageSection;
