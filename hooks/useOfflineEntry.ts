import { useEffect, useState } from 'react';
import { getOfflineCoverage } from '../services/indexedDbCache';

export function useOfflineEntry(userId: string | null, requiresAccount: boolean) {
    const [result, setResult] = useState<{ userId: string; hint: string } | null>(null);

    useEffect(() => {
        if (!userId) {
            setResult(null);
            return;
        }
        let current = true;
        async function checkCoverage(id: string) {
            let hint = '';
            try {
                const coverage = await getOfflineCoverage(id);
                if (!coverage.ready) hint = 'Некоторые разделы могут быть недоступны офлайн.';
            } catch {
                hint = 'Не удалось проверить сохранённые данные.';
            }
            if (current) setResult({ userId: id, hint });
        }
        void checkCoverage(userId);
        return () => { current = false; };
    }, [userId]);

    if (!requiresAccount) return { available: true, hint: '' };
    if (!userId) return { available: false, hint: 'Для первого входа нужен интернет.' };
    return {
        available: true,
        hint: result?.userId === userId ? result.hint : 'Проверяем сохранённые данные…',
    };
}
