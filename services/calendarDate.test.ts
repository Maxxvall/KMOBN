import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDayKey, parseCalendarDate } from './calendarDate';

describe('estimate calendar days', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('groups both ends of a local day with older date-only records', () => {
        vi.stubEnv('TZ', 'Europe/Moscow');
        expect(['2026-12-02T21:30:00Z', '2026-12-03T20:30:00Z', '2026-12-03'].map(localDayKey))
            .toEqual(['2026-12-03', '2026-12-03', '2026-12-03']);
        vi.stubEnv('TZ', 'America/Los_Angeles');
        expect(localDayKey('2026-12-03T07:30:00Z')).toBe('2026-12-02');
        expect(parseCalendarDate('2026-12-03')).toEqual(new Date(2026, 11, 3));
    });
});
