import React, { useEffect, useRef } from 'react';
import { EstimateSubgroup } from '../../types';
import type { AIProposal } from '../../services/aiEstimateProposal';
import { getSectionLabel } from '../../services/estimateSections';
import { useOptionalEstimateSections } from '../../contexts/EstimateSectionsContext';

const money = (amount: number) => amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';

export const AIEstimatePreview: React.FC<{
    proposal: AIProposal;
    requestedType?: string;
    templateName?: string;
    warnings: string[];
    onApply: () => void;
    onCancel: () => void;
}> = ({ proposal, requestedType, templateName, warnings, onApply, onCancel }) => {
    const ref = useRef<HTMLDialogElement>(null);
    const sections = useOptionalEstimateSections();
    useEffect(() => {
        const dialog = ref.current;
        dialog?.showModal();
        return () => dialog?.close();
    }, []);

    const { source, additions, skipped, partial, unpriced, newTotal } = proposal;
    return (
        <dialog ref={ref} aria-labelledby="ai-preview-title" onCancel={onCancel}
            className="m-auto w-[94vw] max-w-xl overflow-hidden rounded-xl border border-border bg-surface p-0 text-text-primary shadow-2xl backdrop:bg-black/70">
            <div className="flex max-h-[85dvh] flex-col">
                <header className="border-b border-border p-4">
                    <h2 id="ai-preview-title" className="text-lg font-bold">Предложение ИИ</h2>
                    <p className="text-sm text-text-secondary">Смета пока не изменена. Существующие позиции сохранятся.</p>
                    <p className="mt-2 text-sm">{proposal.buildingType} · {proposal.area} м²{templateName && ` · Шаблон: ${templateName}`}</p>
                </header>
                <div className="min-h-0 overflow-y-auto p-4 text-sm">
                    {requestedType && requestedType !== proposal.buildingType && (
                        <p className="mb-2 text-amber-400">Задание ИИ: «{requestedType}». В смете останется тип «{proposal.buildingType}».</p>
                    )}
                    {partial && <p className="mb-2 text-amber-400">Расчёт неполный. Проверьте состав и цены.</p>}
                    {unpriced > 0 && <p className="mb-2 text-amber-400">Без цены: {unpriced}. Эти позиции не учтены в сумме.</p>}
                    {skipped > 0 && <p className="mb-2">Пропущено повторов и неподходящих строк: {skipped}.</p>}
                    {source.houseExecutionStatus === 'actual-verified' && <p className="mb-2 text-amber-400">После добавления позиций нужно будет заново подтвердить факт.</p>}
                    {warnings.length > 0 && (
                        <details className="mb-2">
                            <summary className="cursor-pointer">Замечания ИИ ({warnings.length})</summary>
                            <ul className="list-disc break-words pl-5 text-text-secondary">
                                {warnings.map((warning, index) => <li key={index}>{warning}</li>)}
                            </ul>
                        </details>
                    )}
                    <ul className="divide-y divide-border">
                        {additions.map(item => (
                            <li key={item.id} className="py-2">
                                <p className="text-xs text-text-secondary">{getSectionLabel(item.category, source.sectionSnapshot, sections?.document)} · {item.subgroup ?? EstimateSubgroup.WORKS}</p>
                                <p className="break-words font-semibold">{item.name}</p>
                                <p className="tabular-nums">{item.quantity.toLocaleString('ru-RU')} {item.unit}
                                    {item.price > 0 ? ` × ${money(item.price)} = ${money(item.total)}` : ' · Уточнить цену'}</p>
                            </li>
                        ))}
                    </ul>
                </div>
                <footer className="border-t border-border p-4">
                    <p className="mb-3 text-sm tabular-nums">Сейчас {money(source.total)} · <strong>{partial ? 'Промежуточно' : 'С добавлениями'} {money(newTotal)}</strong></p>
                    <div className="flex flex-wrap justify-end gap-2">
                        <button type="button" onClick={onCancel} className="min-h-11 rounded-lg border border-border px-3 text-sm">Не применять</button>
                        <button type="button" onClick={onApply} className="min-h-11 rounded-lg bg-primary px-3 text-sm font-semibold text-white hover:bg-primary-hover">
                            Добавить позиции ({additions.length})
                        </button>
                    </div>
                </footer>
            </div>
        </dialog>
    );
};
