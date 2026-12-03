import { useEffect, useState } from 'react';
import { getOfflineCoverage } from '../services/indexedDbCache';

export function useOfflineEntry(userId: string | null, requiresAccount: boolean) {
    const [result, setResult] = useState<{ userId: string; hint: string; lastPreparedAt: string | null } | null>(null);

    useEffect(() => {
        if (!userId) {
            setResult(null);
            return;
        }
        let current = true;
        async function checkCoverage(id: string) {
            let hint = '';
            let lastPreparedAt: string | null = null;
            try {
                const coverage = await getOfflineCoverage(id);
                lastPreparedAt = coverage.lastPreparedAt;
                if (!coverage.ready) hint = 'Некоторые разделы могут быть недоступны офлайн.';
            } catch {
                hint = 'Не удалось проверить сохранённые данные.';
            }
            if (current) setResult({ userId: id, hint, lastPreparedAt });
        }
        void checkCoverage(userId);
        return () => { current = false; };
    }, [userId]);

    if (!requiresAccount) return { available: true, hint: '', lastPreparedAt: null };
    if (!userId) return { available: false, hint: 'Для первого входа нужен интернет.', lastPreparedAt: null };
    const currentResult = result?.userId === userId ? result : null;
    return {
        available: true,
        hint: currentResult?.hint ?? 'Проверяем сохранённые данные…',
        lastPreparedAt: currentResult?.lastPreparedAt ?? null,
    };
}
