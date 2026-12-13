/** Для режима без облака не обещаем синхронизацию после подключения к сети. */
export const clientAccessMessage = (cloud: boolean, ai: boolean): string => {
    if (!cloud) return 'Локальная сборка. Вход, синхронизация и ИИ не настроены. На чистом устройстве без ранее подключённого профиля сохранить смету нельзя.';
    return ai ? '' : 'ИИ не настроен в этой сборке. Ручной расчёт доступен.';
};

export const sectionSyncMessage = (cloud: boolean, pending: boolean, online: boolean): string => {
    if (!cloud) return 'Облако не подключено';
    if (pending) return 'Сохранено на устройстве · ожидает синхронизации';
    return online ? 'Синхронизировано' : 'Сохранено на устройстве';
};

// Только на этапе сборки. Секреты не пишем в диагностику и не передаём в define.
const serverCredential = (key: string): boolean => {
    if (key.startsWith('sb_secret_') || key.startsWith('sk-')) return true;
    const payload = key.split('.')[1];
    if (!payload) return false;
    try {
        return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).role === 'service_role';
    } catch {
        return false;
    }
};

const validGateway = (value: string, isElectron: boolean): boolean => {
    const relative = value.startsWith('/') && !value.startsWith('//') && !isElectron;
    if ((!relative && !value.startsWith('https://')) || value.includes('\\')) return false;
    try {
        const url = new URL(value, 'https://local.invalid');
        return !url.username && !url.password && !url.search && !url.hash;
    } catch {
        return false;
    }
};

export function assertClientBuild(mode: string, env: Record<string, string | undefined>): void {
    const url = env.VITE_SUPABASE_URL?.trim();
    const key = env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';
    if (env.VITE_OPENROUTER_API_KEY || env.VITE_OPENAI_API_KEY || env.VITE_SUPABASE_SERVICE_ROLE_KEY || serverCredential(key)) {
        throw new Error('Секретный ключ должен находиться на сервере, а не в сборке клиента.');
    }
    if (Boolean(url) !== Boolean(key)) {
        throw new Error('Для Supabase укажите адрес и публичный ключ вместе или оставьте оба пустыми для локальной проверки.');
    }
    const gateway = env.VITE_AI_GATEWAY_URL?.trim();
    if (gateway && !validGateway(gateway, mode.startsWith('electron'))) {
        throw new Error('Для ИИ нужен полный HTTPS-адрес шлюза без параметров. На сайте также разрешён путь /api/ai-chat.');
    }
}
