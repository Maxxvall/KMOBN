import { describe, expect, it } from 'vitest';
import { assertClientBuild, clientAccessMessage, sectionSyncMessage } from './clientBuild';

describe('параметры веб- и Windows-сборки', () => {
    it('allows offline testing and makes the missing services explicit', () => {
        expect(() => assertClientBuild('electron', {})).not.toThrow();
        expect(clientAccessMessage(false, false)).toMatch(/чистом.*сохранить.*нельзя/i);
        expect(clientAccessMessage(false, false)).toMatch(/вход.*синхронизация.*ИИ/i);
        expect(clientAccessMessage(true, false)).toMatch(/ИИ/);
        expect(clientAccessMessage(true, true)).toBe('');
    });

    it('never claims a cloud sync or a successful save without a configured account service', () => {
        for (const pending of [true, false]) for (const online of [true, false]) {
            expect(sectionSyncMessage(false, pending, online)).toBe('Облако не подключено');
        }
        expect(sectionSyncMessage(true, false, true)).toBe('Синхронизировано');
        expect(sectionSyncMessage(true, true, true)).toMatch(/ожидает/);
        expect(sectionSyncMessage(true, false, false)).toMatch(/на устройстве/);
    });

    it('refuses server-only credentials without printing their values', () => {
        for (const key of ['VITE_OPENROUTER_API_KEY', 'VITE_OPENAI_API_KEY', 'VITE_SUPABASE_SERVICE_ROLE_KEY']) {
            const build = () => assertClientBuild('production', { [key]: 'synthetic-value' });
            expect(build).toThrow(/сервер/i);
            expect(build).not.toThrow(/synthetic-value/);
        }
        const role = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url');
        for (const key of ['sb_secret_test', `test.${role}.test`]) {
            expect(() => assertClientBuild('electron', {
                VITE_SUPABASE_URL: 'https://example.invalid', VITE_SUPABASE_ANON_KEY: key,
            })).toThrow(/сервер/i);
        }
    });

    it('requires a complete cloud pair and a full HTTPS gateway for packaged Windows', () => {
        const url = { VITE_SUPABASE_URL: 'https://example.invalid' };
        const cloud = { ...url, VITE_SUPABASE_ANON_KEY: 'sb_publishable_example' };
        const relative = { ...cloud, VITE_AI_GATEWAY_URL: '/api/ai-chat' };
        expect(() => assertClientBuild('production', url)).toThrow(/supabase/i);
        expect(() => assertClientBuild('production', relative)).not.toThrow();
        expect(() => assertClientBuild('electron', relative)).toThrow(/HTTPS/);
        expect(() => assertClientBuild('electron', { ...cloud, VITE_AI_GATEWAY_URL: 'https://example.invalid/api/ai-chat' })).not.toThrow();
        for (const value of ['http://example.invalid/api', '//example.invalid/api', 'https://example.invalid/api?key=test']) {
            expect(() => assertClientBuild('production', { ...cloud, VITE_AI_GATEWAY_URL: value })).toThrow(/HTTPS/);
        }
    });
});
