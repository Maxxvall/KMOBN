# Точки изменений для восьми исправлений

Основание — бриф от 03.12.2026 и перенесённые договорённости. Исходный код на `8831a52`.

## 1. Номер новой сметы и подготовка черновика

- `components/EstimateEditor.tsx` — `createEmptyEstimate` задаёт временные `sm-temp-…` и `SM-<год>-...`. Только `handleSave` проверяет имя клиента, вызывает `resolveSaveLabelIds`, выделяет постоянные ID/номер/порядок новой пустой смете и записывает AI-коррекции. `App.tsx` — `applyEditorDraft` добавляет `preserveEstimateSectionSnapshot`; `handleSaveRequest` получает подготовленный черновик, `handleUnsavedSave` сейчас берёт сырой `editorDraftRef.current`. Обоим способам нужна одинаковая подготовка, включая сохранение меток при незагруженном справочнике. Точки повторного использования — `services/estimateLabels.ts` и `services/estimateSections.ts`.
- `hooks/useEstimateCrud.ts` — `handleSaveEstimate` валидирует и выполняет запись через `mutationQueueRef` с актуальным `estimatesRef.current`. `services/estimateLifecycle.ts` — `applyEstimateSave` ищет цепочку по номеру, поэтому одинаковая временная строка превращает независимые сметы в версии. Уникальный номер новой цепочки следует выделять внутри очереди по свежим номерам через `generateEstimateNumber` из `services/estimateNumber.ts`. Признак новой цепочки должен сохраняться до завершения записи и учитывать черновик дома: `components/HouseCalculator.tsx` передаёт объект с номером `ДОМ-…` в `handleCreateHouseEstimate`, поэтому одного сравнения с `currentEstimate === null` мало. Отдельно проверить действующие версии и архив.

## 2. Переход на другую смету с правками

- `App.tsx` — `handleBackToHistory` → `handleNavigationAttempt` заносит только `pendingView` и пропускает `View.EDITOR`. Открытие сметы из палитры, списка офлайн-изменений и расчёта дома идёт через `handleEditPendingEstimate` → `handleEdit` из `useEstimateCrud`. В палитре есть отдельная команда `create-new` → `handleCreateNew`. Эти операции сейчас очищают черновик без диалога.
- Точки продолжения — `handleUnsavedSave`, `handleUnsavedDiscard`, `handleConfirmSave` и успешное завершение `handleSaveEstimate`. Pending-цель должна различать переход к экрану, открытие выбранного ID и создание новой сметы. После ошибки сохранения цель не исполняется; отмена и Escape закрывают диалог без перехода. Проверить, что открытие другой сметы внутри `View.EDITOR` сбрасывает только данные прежней сессии, а после сохранения цель берётся из актуального списка.

## 3. Каталог работ к моменту пересчёта

- `App.tsx` — `loadWorksData` проверяет `loadedFlags.works`, загружает `loadWorks`, обновляет `works`, флаг и хэш. Эффект загрузки вызывает его для `HOUSE_CALCULATOR`, `WORKS`, `BUNDLES`, `EDITOR`; `HISTORY` подгружает только историю. `recalculateWorkPrices` захватывает значение `works` из рендера. Потребители — `useEstimateCrud.handleEdit` и `App.handleGeneratePdf`, когда статус DRAFT и выставлен `needsPriceUpdate`. Нужен один путь получения каталога, возвращающий данные для немедленного пересчёта, поскольку ожидание React-сеттера само по себе захваченный массив не меняет.
- `services/database.ts` — `loadWorks` использует `readTableCached('works', fetchWorks)`, накладывает outbox и может вернуть локальный снимок перед фоновым обновлением. `services/estimatePricing.ts` — `recalculateEstimateWorkPrices` применяет расценки и считает итог. При добавлении общей загрузки учитывать сбросы аккаунта и не подменять offline-first принудительным сетевым запросом. Контроль — 2 × 300 = 600 ₽ при входе из истории и после посещения «Работ».

## 4. PDF из текущего черновика

- `App.tsx` — команда `export-pdf` внутри `paletteCommands` захватывает `currentEstimate` и скрыта для новой пустой сметы. `handleGeneratePdf` проверяет/пересчитывает переданный объект и складывает `toClientEstimate` в `pendingExportEstimate`; стиль применяет `handlePdfStyleSelect`, договор экспортирует `handleContractNameConfirm` через `services/documentExport.ts`. История отдельно передаёт выбранную сохранённую версию через `generatePdfAction`; источник текущего черновика следует применять именно в команде редактора.
- `components/EstimateEditor.tsx` — `pendingDraftRef`, `flushPendingDraft` и эффекты отправляют копию с задержкой 300 мс. `numericDrafts` содержит ещё не подтверждённые строки, `commitNumericDraft` и `commitActualDraft` обычно работают на blur/Enter. Внешнему действию нужен синхронный актуальный снимок с учётом этих полей и существующих правил `safeNumber` и округления `updateItem`. Ветка ошибок `handleGeneratePdf` сейчас сбрасывает редактор и копию черновика; при ошибке экспорта активного черновика важно сохранить правки и подсветить строки.

## 5. Местный календарный день

- `components/EstimateHistory.tsx` — `filteredEstimates` отбирает даты по `e.date.slice(0, 10)`, хотя `useEstimateCrud.handleSaveEstimate` передаёт `new Date().toISOString()` как `now` в `applyEstimateSave`. Отображение через `new Date(...).toLocaleDateString/toLocaleString` в карточках, таблице и `VersionDropdown` использует локальную зону, но интерпретирует date-only как UTC. У истории нет отдельного агрегатора по дням; ключ дня нужен предикату фильтра и должен совпадать с видимой датой. Сортировка по моменту внутри дня остаётся отдельной операцией.
- `components/Analytics.tsx` — `periodRange` разбирает обе границы произвольного периода в локальной зоне, но `estimatesInPeriod`, `activeEstimates` и `periodComparison.sumInRange` используют `new Date(e.date)`. Дневные ключи UTC формирует `dateKey` для `marginData`, `costPerSqmData`, `expenseTrends`, `categorySeriesByDay` и `estimateCountsByDay`. `formatDateRu` для осей, тултипов и `kpiSubtitlePeriod` снова парсит date-only как UTC. Остальные подписи дат — селектор смет и обе карточки детального сравнения. `dateKey` также используется в именах экспортов.
- `components/ui/date-range-picker.tsx` — общий `DateRangePicker`, локальные `toISODate`, `parseISODate`, `formatRuDate`. Контракт полей — `yyyy-mm-dd`, пустая строка означает открытую границу. Общая логика должна разбирать дату без времени как календарную дату, а timestamp с часовым поясом — как момент с локальным ключом. Проверка — 00:30 МСК, границы включительно, старые date-only записи в зоне западнее UTC, несколько смет в одной дневной корзине.

## 6. Dirty и построение команд

- `components/EstimateEditor.tsx` — эффект `baselineSnapshot` сравнивает `buildEstimateDirtySignature` и сообщает результат при каждом обновлении сметы; `App.tsx` — `handleDirtyChange` → `setEditorDirty` создаёт объект даже для прежнего значения. Пропускать неизменившийся флаг, сохраняя переходы в обе стороны и корректный сброс при смене сметы.
- `App.tsx` — `paletteCommands` сейчас строит `estimates.map` независимо от открытости и зависит от колбэков, включая `handleNavigationAttempt` и `handleGeneratePdf`. Флаг `showCommandPalette` управляет ленивым рендером в конце App; сюда следует привязать сбор списка. Открытая палитра должна получать актуальные действия, а смена текста поиска фильтрует уже собранные команды.

## 7. История версий

- `components/EstimateHistory.tsx` — `estimatesByNumber` группирует `allEstimatesList` по номеру и сортирует версии по убыванию, `estimatesById` индексирует ID. `getVersionHistory` и `getSelectedVersionEstimate` уже используют карты. Эффект `setSelectedVersions` снова строит множество номеров из `estimateList`, для каждого запускает `filter().sort()` и отдельно `some()`. Переиспользовать карты для выбора последней и проверки валидности выбора, включая принадлежность ID правильной группе. Сверить текущие/архивные ряды и фолбэк после удаления выбранной версии.

## 8. Значок окна Electron

- `electron/main.ts` — `getDistPath` указывает на `../dist`; при создании `BrowserWindow` `indexPath` строится из него, а `iconPath` сейчас указывает на `../public/icon.png`. Источник окна — `dist/icon.png` рядом с `index.html`.
- `vite.config.ts` — сборка в `dist`; `package.json` — `build.files` включает `dist/**/*` и `dist-electron/**/*`, а `build.win.icon` указывает на исходник иконки установщика. Проверять путь/наличие в собранном приложении отдельно от исходного дерева.
