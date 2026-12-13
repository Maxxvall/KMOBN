import React, { useState } from 'react';
import type { Estimate } from '../types';

interface Props {
    estimate: Estimate;
    format: 'PDF' | 'JSON';
}

// Показываем именно передаваемые строки. Финансовые начисления не маскируем и не пересчитываем.
export const ClientEstimatePreview: React.FC<Props> = ({ estimate, format }) => {
    const [expanded, setExpanded] = useState(false);
    const charges = estimate.items.filter(item => /наценк|накладн.*расход|резерв|налог|ндс/i.test(item.name));
    return (
        <div className="space-y-2 text-sm">
            {charges.length > 0 && (
                <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-text-primary">
                    Клиент увидит отдельные строки: {charges.map(row => `${row.name} (${row.total.toLocaleString('ru-RU')} ₽)`).join(', ')}.
                </p>
            )}
            <details className="rounded-lg border border-border p-3" onToggle={event => setExpanded(event.currentTarget.open)}>
                <summary className="cursor-pointer font-semibold text-text-primary">Позиции для клиента · {estimate.items.length} · {estimate.total.toLocaleString('ru-RU')} ₽</summary>
                {expanded && <div className="mt-3 max-h-48 space-y-2 overflow-y-auto">
                    {estimate.items.map((row, index) => (
                        <div key={index} className="border-t border-border pt-2">
                            <p className="break-words text-text-primary">{row.name}</p>
                            <p className="text-text-secondary">{row.quantity.toLocaleString('ru-RU')} {row.unit} × {row.price.toLocaleString('ru-RU')} ₽ · {row.total.toLocaleString('ru-RU')} ₽</p>
                        </div>
                    ))}
                </div>}
            </details>
            <p className="text-xs leading-relaxed text-text-secondary">
                {format === 'PDF' ? 'В премиальном PDF возможны ссылки на материалы. ' : 'В JSON есть имя клиента, номер, дата, статус, версия, параметры объекта, разделы и идентификаторы сметы и строк. '}
                Фактические расходы и внутренние примечания не передаются.
            </p>
        </div>
    );
};
