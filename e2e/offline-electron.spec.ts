import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { OFFLINE_TABLES, startMockSupabaseServer } from './mockSupabaseServer';

const projectRoot = process.cwd();

const launchApp = async (userDataDir: string, initialOffline: boolean): Promise<{ app: ElectronApplication; page: Page }> => {
  const app = await electron.launch({
    args: [projectRoot],
    cwd: projectRoot,
    env: {
      ...process.env,
      KMOBN_E2E: '1',
      KMOBN_E2E_USER_DATA_DIR: userDataDir,
      KMOBN_E2E_INITIAL_OFFLINE: initialOffline ? '1' : '0',
    },
  });
  if (initialOffline) await app.context().setOffline(true);
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
};

const signIn = async (page: Page) => {
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const loginDialog = page.getByRole('dialog');
  await loginDialog.locator('input[autocomplete="email"]').fill('offline@example.test');
  await loginDialog.locator('input[autocomplete="current-password"]').fill('password');
  await loginDialog.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByTestId('offline-readiness').filter({ visible: true })).toContainText('Офлайн готово');
};

const openDrawerSection = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Открыть меню', exact: true }).click();
  await page.getByRole('dialog', { name: 'Меню приложения' }).getByRole('button', { name, exact: true }).click();
};

test('keeps unsaved edits on cancel and opens the requested estimate after saving', async () => {
  const mock = await startMockSupabaseServer();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kmobn-electron-estimates-e2e-'));
  let app: ElectronApplication | undefined;
  try {
    const launched = await launchApp(userDataDir, false);
    app = launched.app;
    const { page } = launched;
    await signIn(page);
    const timezone = await page.context().newCDPSession(page);
    await timezone.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Moscow' });
    await page.clock.setFixedTime(new Date('2026-12-02T21:30:00Z'));
    const runCommand = async (name: string) => {
      await page.keyboard.press('Control+k');
      const palette = page.getByRole('dialog', { name: 'Поиск и команды' });
      await palette.getByRole('combobox').fill(name);
      await palette.getByRole('option').first().click();
    };
    const client = page.getByPlaceholder('Имя клиента');
    const date = page.getByLabel('Дата', { exact: true });
    const name = 'Два проекта E2E';
    await page.getByRole('button', { name: 'Создать смету', exact: true }).click();
    await expect(date).toHaveValue('2026-12-03');
    await date.fill('2026-12-09');
    await client.fill(name);
    await runCommand('Клиент E2E');
    await page.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(client).toHaveValue(name);
    await expect(date).toHaveValue('2026-12-09');
    await timezone.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' });
    await runCommand('Клиент E2E');
    await page.getByRole('button', { name: 'Сохранить изменения и продолжить' }).click();
    await page.getByRole('button', { name: 'Сохранить изменения в v1' }).click();
    await expect(client).toHaveValue('Клиент E2E');
    await expect(date).toHaveValue('2026-07-13');

    await timezone.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Moscow' });
    await runCommand('Новая смета');
    await client.fill(name);
    await page.getByRole('button', { name: 'Сохранить смету', exact: true }).click();
    await page.getByRole('button', { name: 'Сохранить изменения в v1' }).click();
    await expect(page.getByRole('heading', { name: 'История смет' })).toBeVisible();
    const rows = () => mock.rows.estimates.filter(row => row.payload?.client === name);
    await expect.poll(() => rows().length).toBe(2);
    expect(rows().map(row => row.payload?.version)).toEqual([1, 1]);
    expect(new Set(rows().map(row => row.payload?.estimateNumber)).size).toBe(2);
    await runCommand(name);
    await expect(date).toHaveValue('2026-12-03');
  } finally {
    await app?.close().catch(() => undefined);
    await mock.close();
    await fs.rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
});

test('persists an offline material across Electron restart and syncs push before pull', async () => {
  const mock = await startMockSupabaseServer();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kmobn-electron-e2e-'));
  let firstApp: ElectronApplication | null = null;
  let secondApp: ElectronApplication | null = null;

  try {
    const first = await launchApp(userDataDir, false);
    firstApp = first.app;

    await signIn(first.page);
    const initiallyFetched = new Set(
      mock.logs.filter(log => log.method === 'GET' && log.table && OFFLINE_TABLES.includes(log.table as typeof OFFLINE_TABLES[number])).map(log => log.table),
    );
    expect(initiallyFetched).toEqual(new Set(OFFLINE_TABLES));

    await openDrawerSection(first.page, 'Материалы');
    const backgroundSyncLogStart = mock.logs.length;
    await first.page.getByPlaceholder('Наименование материала').fill('Материал из фоновой синхронизации');
    await first.page.getByPlaceholder('Цена (₽)').fill('777');
    await first.page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(first.page.getByText('Материал из фоновой синхронизации', { exact: true }).first()).toBeVisible();
    await expect.poll(() => mock.logs.slice(backgroundSyncLogStart).some(log => log.method === 'POST' && log.table === 'materials')).toBe(true);
    await expect(first.page.getByTestId('offline-readiness').filter({ visible: true })).toContainText('Офлайн готово');
    expect(mock.logs.slice(backgroundSyncLogStart).some(log => log.method === 'GET' && log.table && OFFLINE_TABLES.includes(log.table as typeof OFFLINE_TABLES[number]))).toBe(false);

    await first.app.context().setOffline(true);
    await openDrawerSection(first.page, 'Материалы');
    await first.page.getByPlaceholder('Наименование материала').fill('Материал из оффлайна');
    await first.page.getByPlaceholder('Цена (₽)').fill('1234');
    await first.page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(first.page.getByText('Материал из оффлайна', { exact: true }).first()).toBeVisible();
    await expect(first.page.getByTestId('sync-pending-count').filter({ visible: true })).toContainText('1');

    await first.app.close();
    firstApp = null;

    const second = await launchApp(userDataDir, true);
    secondApp = second.app;
    await openDrawerSection(second.page, 'Материалы');
    const offlineSeedIds = await second.page.evaluate(async tables => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('kmobn_indexeddb_cache');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return Promise.all(tables.map(table => new Promise<string[]>((resolve, reject) => {
        const request = database.transaction(table, 'readonly').objectStore(table).getAll();
        request.onsuccess = () => resolve((request.result as Array<{ id: string }>).map(row => row.id));
        request.onerror = () => reject(request.error);
      })));
    }, [...OFFLINE_TABLES]);
    expect(offlineSeedIds.map((ids, index) => (
      OFFLINE_TABLES[index] === 'estimate_sections'
        ? ids.includes(mock.user.id)
        : ids.some(id => id.startsWith('seed-'))
    ))).toEqual(OFFLINE_TABLES.map(() => true));
    await expect(second.page.getByText('Материал из оффлайна', { exact: true }).first()).toBeVisible();
    await expect(second.page.getByTestId('sync-pending-count').filter({ visible: true })).toContainText('1');
    await expect(second.page.getByTestId('offline-readiness').filter({ visible: true })).toContainText('Офлайн готово');

    const reconnectLogStart = mock.logs.length;
    await second.app.context().setOffline(false);

    await expect.poll(() => mock.logs.slice(reconnectLogStart).some(log => log.method === 'POST' && log.table === 'materials')).toBe(true);
    await expect(second.page.getByTestId('sync-pending-count')).toHaveCount(0);
    await expect(second.page.getByTestId('offline-readiness').filter({ visible: true })).toContainText('Офлайн готово');
    await expect(second.page.getByText(/Данные синхронизированы \(1\)/)).toBeVisible();

    const reconnectLogs = mock.logs.slice(reconnectLogStart);
    const pushIndex = reconnectLogs.findIndex(log => log.method === 'POST' && log.table === 'materials');
    const pullIndex = reconnectLogs.findIndex((log, index) => index > pushIndex && log.method === 'GET' && log.table === 'materials');
    expect(pushIndex).toBeGreaterThanOrEqual(0);
    expect(pullIndex).toBeGreaterThan(pushIndex);
    expect(mock.rows.materials.some(row => row.payload?.name === 'Материал из оффлайна')).toBe(true);
  } finally {
    await firstApp?.close().catch(() => undefined);
    await secondApp?.close().catch(() => undefined);
    await mock.close();
    await fs.rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
});

test('persists empty engineering sections across an offline Electron restart and syncs them', async () => {
  const mock = await startMockSupabaseServer();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kmobn-electron-sections-e2e-'));
  let firstApp: ElectronApplication | null = null;
  let secondApp: ElectronApplication | null = null;

  try {
    const first = await launchApp(userDataDir, false);
    firstApp = first.app;

    await signIn(first.page);

    await first.app.context().setOffline(true);
    await openDrawerSection(first.page, 'Разделы смет');
    await first.page.getByRole('button', { name: 'Добавить раздел', exact: true }).click();
    const sectionDialog = first.page.getByRole('dialog');
    await sectionDialog.getByLabel('Название').fill('Ландшафтные работы');
    await sectionDialog.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(first.page.getByText('Ландшафтные работы', { exact: true })).toBeVisible();

    await first.page.getByRole('button', { name: 'Сметы', exact: true }).first().click();
    await first.page.getByRole('button', { name: 'Создать смету', exact: true }).click();
    await first.page.getByPlaceholder('Имя клиента').fill('Offline engineering sections');
    const sectionSelect = first.page.getByLabel('Добавить раздел');
    await sectionSelect.selectOption({ label: 'Водоснабжение/Сантехника' });
    await sectionSelect.selectOption({ label: 'Канализация' });
    await sectionSelect.selectOption({ label: 'Ландшафтные работы' });
    await expect(first.page.getByRole('heading', { name: /Водоснабжение\/Сантехника/ })).toBeVisible();
    await expect(first.page.getByRole('heading', { name: /Канализация/ })).toBeVisible();
    await expect(first.page.getByRole('heading', { name: /Ландшафтные работы/ })).toBeVisible();

    await first.page.getByRole('button', { name: 'Сохранить смету', exact: true }).click();
    const saveDialog = first.page.getByRole('dialog');
    await saveDialog.getByRole('button', { name: /Сохранить изменения/ }).click();
    await expect(first.page.getByText('Offline engineering sections', { exact: true }).first()).toBeVisible();
    await expect(first.page.getByTestId('sync-pending-count').filter({ visible: true })).toHaveText(/Локально:? [1-9]\d*/);

    await first.app.close();
    firstApp = null;

    const second = await launchApp(userDataDir, true);
    secondApp = second.app;
    await openDrawerSection(second.page, 'Разделы смет');
    await expect(second.page.getByText('Ландшафтные работы', { exact: true })).toBeVisible();
    await second.page.getByRole('button', { name: 'Сметы', exact: true }).first().click();
    const savedRow = second.page.getByRole('row').filter({ hasText: 'Offline engineering sections' });
    await savedRow.getByRole('button', { name: 'Открыть смету', exact: true }).click();
    await expect(second.page.getByRole('heading', { name: /Водоснабжение\/Сантехника/ })).toBeVisible();
    await expect(second.page.getByRole('heading', { name: /Канализация/ })).toBeVisible();
    await expect(second.page.getByRole('heading', { name: /Ландшафтные работы/ })).toBeVisible();

    const reconnectLogStart = mock.logs.length;
    await second.app.context().setOffline(false);
    await expect.poll(() => mock.logs.slice(reconnectLogStart).some(log => log.method === 'POST' && log.path.startsWith('/rest/v1/rpc/save_estimate_sections'))).toBe(true);
    await expect.poll(() => mock.logs.slice(reconnectLogStart).some(log => log.method === 'POST' && log.table === 'estimates')).toBe(true);
    await expect(second.page.getByTestId('sync-pending-count')).toHaveCount(0);
    expect(mock.rows.estimates.some(row => (
      row.payload?.client === 'Offline engineering sections'
      && Array.isArray(row.payload?.selectedSections)
      && row.payload.selectedSections.includes('ВОДОСНАБЖЕНИЕ/САНТЕХНИКА')
      && row.payload.selectedSections.includes('КАНАЛИЗАЦИЯ')
      && row.payload.selectedSections.some((section: unknown) => typeof section === 'string' && section.startsWith('custom:'))
    ))).toBe(true);
    expect(mock.rows.estimate_sections[0]?.payload?.definitions).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Ландшафтные работы', archived: false }),
    ]));
  } finally {
    await firstApp?.close().catch(() => undefined);
    await secondApp?.close().catch(() => undefined);
    await mock.close();
    await fs.rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
});
