# Project rules

- A small visual or copy change in the React UI needs code and diff inspection only. Do not automatically start Vite, Electron, Playwright, lint, test or build; the user may verify it manually.
- Treat estimates/calculations, local persistence, Supabase, import/export, PDF/DOCX/XLSX output and Electron main-process changes as behaviour changes with a focused check.
- Run `npm run test` for changed calculation or service behaviour; run Electron E2E only for a changed desktop integration flow. Use a build only when the change affects packaging, Vite config or release behaviour.
- Do not expose Supabase credentials or local persisted user data in logs or reports.

<!-- autopilot:start -->
# Каркас Мастер (karkas-master)

Генератор строительных смет: React 19 + TS strict веб-приложение с офлайн-режимом (PWA), Supabase и Electron-обёрткой; код лежит плоско в корне репозитория, папки `src/` нет.

## Команды

| Команда | Что делает |
|---------|------------|
| `npm install` | Установить зависимости |
| `npm run check` | Основная приёмка и CI: typecheck + lint + vitest |
| `npm run typecheck` / `npm run lint` / `npm run test` | Отдельные проверки |
| `npx vitest run services/dataTransfer.test.ts` | Один тест-файл (подставить нужный путь) |
| `npm run test:e2e:electron` | Electron E2E (сборка build:electron:e2e + playwright -c playwright.electron.config.ts; спеки в `e2e/`) |

## Где что

- Точки входа: `index.tsx` → `App.tsx` (корень репозитория — верхнеуровневая навигация и состояние).
- Домен-слой — `services/` (~80 файлов: сметы, кровля, раскрой, supabase, AI, PDF/DOCX/XLSX); тесты колокализованы `*.test.ts` рядом (vitest).
- `electron/`: `main.ts` — лог рендерера в `userData/app.log` (fire-and-forget) и автоапдейт electron-updater (`autoDownload=false`); `types.ts` — контракт `ElectronAPI` (`window.electronAPI`); `preload.ts` — contextIsolation.
- `components/estimate-editor/` — подкомпоненты редактора смет + `sectionReorderGesture` (удержание ~400 мс переносит раздел).
- `supabase/migrations/` + `supabase/tests/*.sql` — SQL-регрессии RPC (bootstrap/fixtures рядом).
- Архитектура и поток данных — `docs/architecture.md`, термины — `CONTEXT.md`, решения — `docs/adr/`.
- `services/sqmAnalytics.ts` — домен «стоимость м² по комплектациям»: classifySqmCompletion (ступени: сохранённый sqmPackage → снапшот → фраза в типе строения/«Пояснении»), buildSqmAnalytics (медиана/диапазон/количество), панель «Требуют проверки»; тесты рядом.
- `components/analytics/SqmByPackageSection.tsx` — UI блока «Стоимость м² по комплектациям» в Аналитике (режим «Обзор»); подтверждения пишутся ТОЛЬКО в поля сметы sqmPackage/sqmAreaBase/sqmConfirmedAt через колбэк App, цены/площади не меняются.

## Подводные камни

- Два стиля отступов: старые файлы 4 пробела, новые 2 — в правке следовать стилю конкретного файла, не переформатировать.
- Компоненты пишутся как `React.FC` — соблюдать локальный стиль.
- Tailwind-кастомы `max-w-8xl` (1500px) и экран `3xl` (1920px) объявлены в `tailwind.config.js` — в дефолтном Tailwind их нет.
- Офлайн-ядро outbox-first: `services/offlineSync.ts`, `offlineQueue.ts`, `indexedDbCache.ts` — не трогать без нужды; `runtimeCaching: []` в vite.config.ts пуст намеренно (SW не должен переигрывать устаревшие строки Supabase).
- Общий итог сметы считает `calculateEstimateTotal` (`services/estimatePricing.ts`) по сохранённым итогам строк. При изменении количества итог строки рассчитывается после округления количества.
- Редактор хранит дробный ввод количества и цены как текст до подтверждения. Черновик передаётся в App с задержкой 300 мс и сбросом при потере фокуса или размонтировании. При ширине 768 px и выше список и редактор монтируют десктопный вариант, на меньшей ширине — мобильный.
- Кнопка сохранения и переход с сохранением читают актуальную форму через `prepareSave()`. PDF из редактора читает черновик через `flushDraft()` без записи сметы. Оба пути учитывают текущий числовой ввод сразу, даже пока App ждёт отложенное обновление.
- Пересчёт расценок сохранённого черновика требует `loadWorks({ requireSnapshot: true })`. Подтверждённый пустой каталог считается полным снимком. При отсутствии полного снимка частичные офлайн-данные годятся для списка работ.
- История, аналитика и календарь используют `localDayKey` из `services/calendarDate.ts`. Timestamp переводится в локальный день, а `YYYY-MM-DD` сохраняет указанный календарный день.
- Сохранение и архивация смет идут через одну очередь в `hooks/useEstimateCrud.ts`. Импорт очищает метаданные синхронизации в `services/dataTransfer.ts`.
- `kmobn:cache-update` передаёт полный снимок или частичное обновление по id (`detail.partial`). Хэши сравнения и поле кэша `hash` используют `fingerprintData`, проверка дублей — полный `hashData`.
- `xlsx` pinned на CDN-тарбол в package.json — не заменять на npm-версию.
- Кровельная математика: `roofFactor` (карта по форме крыши) и `ROOF_AREA_PITCH_FACTOR = 1.15` (площадь кровли) в `services/houseCalculator.ts` — две разные величины, не смешивать.
- Распознавание комплектации из текста: «тёплый контур без отделки» — это определение warm-shell, НЕ отрицание; конфликтные отрицания («под ключ без инженерии») и несколько разных пакетов → «требует проверки», не угадывать; «каркас» — технология, не комплектация, подсказки не даёт. Матчеры — общий справочник HOUSE_PACKAGE_MATCHERS в services/houseCalculator.ts, не дублировать ключевые слова.
- Подтверждённая комплектация/база площади хранятся в самой смете (schemaless payload jsonb — SQL-миграция не нужна), но новые поля Estimate обязаны попадать в components/estimateEditorSignature.ts (dirty-детект) и в InternalEstimateField services/clientEstimate.ts (не уезжают в клиентские экспорты).

## Окружение (только имена, значений не логируем)

- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` — services/supabase.ts; тот же набор в `.env.electron-e2e`.
- `VITE_OPENROUTER_API_KEY`, `VITE_OPENROUTER_BASE_URL`, `VITE_OPENROUTER_MODEL`, `VITE_OPENROUTER_SITE_URL`, `VITE_OPENROUTER_SITE_NAME`, `VITE_AI_GATEWAY_URL` — services/aiConfig.ts.
- `KMOBN_E2E`, `KMOBN_E2E_USER_DATA_DIR` — electron/main.ts; `SUPABASE_URL` \| `VITE_SUPABASE_URL` — api/ai-chat.ts.

## Как здесь работает Autopilot

Сборка ведётся навыком `/autopilot`. Требования, спецификация и таски — в `.autopilot/`.
Текущие договорённости и открытые пункты — `.autopilot/PROGRESS.md`, обзор сборок — `.autopilot/dashboard.html`. Требование из `manifest.md` может снять
только пользователь. Прерванную сборку продолжает «продолжи автопилот».

### Правка без автопилота

Мелкий баг или доводка после сборки — обычная сессия, без прогона.

Сначала прочитай:
1. `.autopilot/PROGRESS.md` — что не доделано, известные баги, о чём договорились с пользователем.
2. Что правили после последней сборки — первая строка таблицы в разделе «История git».
3. Только если правка их касается: почему сделано так — `docs/adr/`; что именно просили — `manifest.md` в папке сборки (указана в начале `PROGRESS.md`).

После правки:
- коммит — по правилам «История git» ниже;
- строка в «Правки без автопилота» в `.autopilot/PROGRESS.md`: дата — что — почему;
- починенный пункт из «Не доделано» или «Известные баги» — удали;
- договорились о том, что следующая сборка не должна пересматривать, — строка в «Договорились», словами пользователя.

### История git

Целиком не читай — бери срез под вопрос:

| Вопрос | Команда |
|---|---|
| что правили после последней сборки | `git log --oneline "$(git log -1 --format=%h --grep='^Autopilot: сборка сдана')"..HEAD -- . ':(exclude).autopilot'` |
| всё, что делали ради требования | `git log --oneline --grep="R02"` |
| история файла | `git log --oneline -10 -- <файл>` |
| когда появился или исчез код | `git log --oneline -S "<фрагмент>"` |
| почему строка такая | `git blame -L <с>,<по> <файл>`, затем `git show <sha>` |
| что внутри коммита | `git show --stat <sha>` |

Коммит: заголовок — что (`fix: даты в одном формате`), тело — почему, трейлер
`--trailer "Requirements: R02"`, если правка касается требования из `manifest.md`.
Заголовок `Autopilot: сборка сдана` пишет только автопилот — по нему находят последнюю сборку.
<!-- autopilot:end -->

