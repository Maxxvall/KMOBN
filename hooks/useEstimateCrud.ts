import { useCallback, useRef } from 'react';
import { addTemplate as addTemplateToDb, deleteEstimateById, deleteEstimates, deleteEstimatesByNumber, deleteTemplate as deleteTemplateFromDb, saveEstimates } from '../services/database';
import { validateEstimate } from '../services/estimateValidation';
import { Estimate, ProjectTemplate } from '../types';
import { createOperationId } from '../services/operationId';
import { buildEstimateDuplicateDeletePlan, type EstimateDuplicateDeleteRequest } from '../services/estimateIntelligence';
import { applyEstimateSave, setEstimateChainArchived } from '../services/estimateLifecycle';

type SaveMode = 'overwrite' | 'new';

type UseEstimateCrudParams = {
  estimates: Estimate[];
  estimatesRef: React.RefObject<Estimate[]>;
  setEstimates: React.Dispatch<React.SetStateAction<Estimate[]>>;
  setTemplates: React.Dispatch<React.SetStateAction<ProjectTemplate[]>>;
  setEditorValidationResult: React.Dispatch<React.SetStateAction<ReturnType<typeof validateEstimate> | null>>;
  setSync: React.Dispatch<React.SetStateAction<{ visible: boolean; message: string; type: 'success' | 'error' | 'info' }>>;
  showSyncStatus: (message: string, type: 'success' | 'error' | 'info', durationMs: number) => void;
};

export const useEstimateCrud = ({
  estimates,
  estimatesRef,
  setEstimates,
  setTemplates,
  setEditorValidationResult,
  setSync,
  showSyncStatus,
}: UseEstimateCrudParams) => {
  // Number allocation, new versions and archiving all read the latest list inside this queue.
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());

  const handleSaveEstimate = useCallback(async (draft: Estimate, saveMode: SaveMode, newChain: boolean, restoreFromArchive: boolean): Promise<boolean> => {
    const validation = validateEstimate(draft);
    if (validation.issues.length > 0) {
      setEditorValidationResult(validation);
      alert(
        `Есть ошибки в смете:\n` +
        `Проблемных строк: ${validation.invalidItemIds.size}. Ошибок: ${validation.issues.length}.\n` +
        `Исправьте перед сохранением.`,
      );
      return false;
    }

    const write = mutationQueueRef.current.then(async () => {
      const updatedEstimates = applyEstimateSave({
        estimates: estimatesRef.current,
        draft,
        saveMode,
        newChain,
        now: new Date().toISOString(),
        newId: `sm-id-${createOperationId()}`,
        restoreFromArchive,
      });
      await saveEstimates(updatedEstimates);
      setEstimates(updatedEstimates);
    });
    mutationQueueRef.current = write.catch(() => undefined);
    try {
      await write;
      return true;
    } catch (error) {
      console.error('Failed to save estimate to DB:', error);
      showSyncStatus('Ошибка сохранения сметы в БД', 'error', 4000);
      return false;
    }
  }, [estimatesRef, setEstimates, setEditorValidationResult, showSyncStatus]);

  const handleSetArchived = useCallback((estimate: Estimate, archived: boolean) => {
    mutationQueueRef.current = mutationQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        const updatedEstimates = setEstimateChainArchived(estimatesRef.current, estimate.estimateNumber, archived);
        await saveEstimates(updatedEstimates);
        setEstimates(updatedEstimates);
        showSyncStatus(
          archived ? 'Смета перемещена в архив и исключена из расчёта дома' : 'Смета возвращена в текущие',
          'success',
          3000,
        );
      })
      .catch(error => {
        console.error('Failed to update estimate archive state:', error);
        setSync({ visible: true, message: 'Не удалось изменить архив', type: 'error' });
      });
  }, [estimatesRef, setEstimates, setSync, showSyncStatus]);

  const handleDeleteEstimate = useCallback(async (estimateToDelete: Estimate) => {
    if (!window.confirm(`Вы уверены, что хотите удалить смету №${estimateToDelete.estimateNumber} и все ее версии? Это действие необратимо.`)) return;
    const estimateNumberToDelete = estimateToDelete.estimateNumber;
    try {
      await deleteEstimatesByNumber(estimateNumberToDelete);
      setEstimates(prevEstimates => prevEstimates.filter(e => e.estimateNumber !== estimateNumberToDelete));
      showSyncStatus('Сметы удалены из БД', 'success', 2000);
    } catch (error) {
      console.error('Failed to delete estimates from DB:', error);
      showSyncStatus('Ошибка удаления смет в БД', 'error', 4000);
    }
  }, [setEstimates, showSyncStatus]);

  const handleDeleteEstimateVersion = useCallback(async (estimateToDelete: Estimate) => {
    const estimateNumber = estimateToDelete.estimateNumber;
    const versionHistory = estimates
      .filter(e => e.estimateNumber === estimateNumber)
      .sort((a, b) => b.version - a.version);

    if (versionHistory.length === 0) {
      alert('Версия не найдена. Обновите список и попробуйте снова.');
      return;
    }

    const isOnlyVersion = versionHistory.length === 1;
    const latestVersionId = versionHistory[0].id;
    const isLatest = estimateToDelete.id === latestVersionId;

    let confirmMessage = '';
    if (isOnlyVersion) {
      confirmMessage = `Вы уверены, что хотите удалить смету №${estimateToDelete.estimateNumber} целиком? Это удалит единственную версию и всю цепочку.`;
    } else if (!isLatest) {
      confirmMessage = `Вы удаляете промежуточную версию v${estimateToDelete.version}. Это может нарушить историю изменений. Продолжить?`;
    } else {
      confirmMessage = `Вы уверены, что хотите удалить версию v${estimateToDelete.version} сметы №${estimateToDelete.estimateNumber}?`;
    }

    if (!window.confirm(confirmMessage)) return;

    try {
      if (isOnlyVersion) {
        await deleteEstimateById(estimateToDelete.id);
        const updatedEstimates = estimates.filter(e => e.id !== estimateToDelete.id);
        await saveEstimates(updatedEstimates);
        setEstimates(updatedEstimates);
        showSyncStatus('Смета полностью удалена', 'success', 2000);
      } else {
        const deletedId = estimateToDelete.id;
        const remainingVersions = versionHistory.filter(e => e.id !== deletedId);
        const newRoot = [...remainingVersions].sort((a, b) => {
          const vA = typeof a.version === 'number' ? a.version : 0;
          const vB = typeof b.version === 'number' ? b.version : 0;
          if (vB !== vA) return vB - vA;
          return new Date(b.date).getTime() - new Date(a.date).getTime();
        })[0];

        // Reparent: ensure all remaining versions point to valid root
        const reparentMap = new Map<string, { parentId?: string; isArchived?: boolean }>();
        for (const e of remainingVersions) {
          if (e.id === newRoot.id) {
            // New root: remove parentId, keep status as-is
            reparentMap.set(e.id, { parentId: undefined });
          } else {
            // Non-root: ensure parentId points to new root if it was pointing to deleted version
            const needsReparent = e.parentId === deletedId || e.parentId === undefined;
            reparentMap.set(e.id, {
              parentId: needsReparent ? newRoot.id : e.parentId,
            });
          }
        }

        await deleteEstimateById(deletedId);
        const updatedEstimates = estimates
          .filter(e => e.id !== deletedId)
          .map(e => {
            const patch = reparentMap.get(e.id);
            return patch ? { ...e, ...patch } : e;
          });
        await saveEstimates(updatedEstimates);
        setEstimates(updatedEstimates);
        showSyncStatus(isLatest ? 'Версия удалена, главная обновлена' : 'Версия сметы удалена', 'success', 2000);
      }
    } catch (error) {
      console.error('Failed to delete estimate version from DB:', error);
      showSyncStatus('Ошибка удаления версии в БД', 'error', 4000);
    }
  }, [estimates, setEstimates, showSyncStatus]);

  const handleDeleteVersionDuplicates = useCallback(async (requests: EstimateDuplicateDeleteRequest[]): Promise<number> => {
    if (requests.length === 0) return 0;
    try {
      const plan = buildEstimateDuplicateDeletePlan(estimates, requests);
      if (plan.deleteIds.length === 0) return 0;
      await deleteEstimates(plan.deleteIds);
      const deleteSet = new Set(plan.deleteIds);
      setEstimates(current => current.filter(estimate => !deleteSet.has(estimate.id)));
      return plan.deleteIds.length;
    } catch (error) {
      console.error('Failed to delete version duplicates:', error);
      throw error;
    }
  }, [estimates, setEstimates]);

  const handleSaveAsTemplate = useCallback(async (estimate: Estimate) => {
    const templateName = prompt('Введите название шаблона:');
    if (templateName) {
      const newTemplate: ProjectTemplate = {
        id: `template-${Date.now()}`,
        name: templateName,
        baseArea: estimate.area,
        items: estimate.items,
        sortOrder: Date.now(),
      };
      try {
        await addTemplateToDb(newTemplate);
        setTemplates(prev => [...prev, newTemplate]);
        alert('Шаблон сохранен!');
      } catch (error) {
        console.error('Failed to save template:', error);
        alert('Не удалось сохранить шаблон.');
      }
    }
  }, [setTemplates]);

  const handleDeleteTemplate = useCallback(async (templateId: string) => {
    // Подтверждение теперь живёт внутри DeleteButton (R04.1); window.confirm снят.
    // Контракт кнопки: reject — кнопка возвращается в покой, галочка «done»
    // только на реальном удалении, поэтому сбой БД пробрасывается дальше.
    try {
      await deleteTemplateFromDb(templateId);
      setTemplates(prev => prev.filter(t => t.id !== templateId));
    } catch (error) {
      console.error('Failed to delete template:', error);
      alert('Не удалось удалить шаблон.');
      throw error;
    }
  }, [setTemplates]);

  return {
    handleSaveEstimate,
    handleDeleteEstimate,
    handleDeleteEstimateVersion,
    handleDeleteVersionDuplicates,
    handleSetArchived,
    handleSaveAsTemplate,
    handleDeleteTemplate,
  };
};
