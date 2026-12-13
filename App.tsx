import { getActiveEstimateLabels } from './services/estimateLabels';
import React, { useMemo, useState, useCallback, useEffect, useLayoutEffect, useRef, lazy, Suspense } from 'react';
import FocusLock from 'react-focus-lock';
import type { User } from '@supabase/supabase-js';
import type { UpdateDownloadProgress } from './electron/types';
import { BoardSpec, Estimate, View, EstimateStatus, ProjectTemplate, Material, Work, EstimateSubgroup, WorkBundle, UserSubscription, normalizeKey, findDuplicates, EstimateSectionsDocument, CustomSectionId, SectionId } from './types';
import SyncToast from './components/SyncToast';
import Header from './components/Header';
import StatusIndicators from './components/StatusIndicators';
import OfflineChangesModal from './components/OfflineChangesModal';
import PdfStyleModal from './components/PdfStyleModal';
import ContractNameModal from './components/ContractNameModal';
import ScrollToTop from './components/ScrollToTop';
import Login from './components/Login';
import ProfileModal from './components/ProfileModal';
import ErrorBoundary from './components/ErrorBoundary';
import LandingPage from './components/LandingPage.tsx';
import EntryActions from './components/EntryActions';
import { useOfflineEntry } from './hooks/useOfflineEntry';
import UpdateBanner from './components/UpdateBanner';
import WikiSkeleton from './components/Wiki/WikiSkeleton';
import AppLoadingSkeleton from './components/AppLoadingSkeleton';
import { useOfflineSync } from './hooks/useOfflineSync';
import { validateEstimate, type EstimateValidationResult } from './services/estimateValidation';
import { hashData, memoizedFingerprint } from './services/hashing';
import { EstimateProvider } from './contexts/EstimateContext';
import type { EstimateEditorHandle } from './components/EstimateEditor';
import { CatalogProvider } from './contexts/CatalogContext';
import { SubscriptionProvider } from './contexts/SubscriptionContext';
import { SyncProvider } from './contexts/SyncContext';
import { EstimateSectionsProvider } from './contexts/EstimateSectionsContext';
import { loadEstimates, refreshEstimatesFromRemote, saveEstimates, loadTemplates, loadMaterials, saveMaterials, addMaterial, updateMaterial, deleteMaterial, deleteMaterials, loadWorks, saveWorks, addWork, updateWork, deleteWork, deleteWorks, loadBundles, saveBundles, addBundle, updateBundle, deleteBundle, loadEstimateSections, saveEstimateSections } from './services/database';
import { addEstimateLabel, renameEstimateLabel, deleteEstimateLabel, addUserEstimateSection, createEstimateSectionsDocument, getResolvedEstimateSections, normalizeEstimateSectionsDocument, preserveEstimateSectionSnapshot, renameUserEstimateSection, reorderEstimateSections, resolveEstimateSectionsConflict, setUserEstimateSectionArchived } from './services/estimateSections';
import type { CacheTableKey } from './services/indexedDbCache';
import type { PendingChange } from './services/offlineQueue';
import supabase, { isSupabaseConfigured } from './services/supabase';
import { hasOpenRouterKey } from './services/aiConfig';
import { clientAccessMessage } from './services/clientBuild';
import { useDebouncedSave } from './hooks/useDebouncedSave';
import { useEstimateCrud } from './hooks/useEstimateCrud';
import { normalizeEstimateChains } from './services/estimateLifecycle';
import { toClientPdfEstimate } from './services/clientEstimate';
import {
    getUserSubscription,
    incrementAiUsage,
    normalizeSubscriptionUsage,
    updateUserSubscription,
} from './services/subscriptionService';
import { setupAppUsageTracking } from './services/appUsage';
import { exportContractPdf, exportEstimatePdfColored, exportEstimatePdfPlain } from './services/documentExport';
import { IconBook, IconBriefcase, IconChartSquare, IconChevronRight, IconDocument, IconDocumentDownload, IconFileText, IconHome, IconLayers, IconPlus, IconStarsSparkles, IconTag } from '@devigner-ui/icons';
import type { PaletteCommand } from './components/CommandPalette';
import { clearOfflineUser, getOfflineUser, rememberOfflineUser } from './services/offlineIdentity';
import { buildCatalogDuplicateDeletePlan, type CatalogDuplicateDecision } from './services/duplicateManagement';
import { recalculateEstimateWorkPrices } from './services/estimatePricing';
import type { SqmFieldPatch } from './services/sqmAnalytics';

// Merges a partial cache-update snapshot into the current list by record id.
// Partial events carry only the changed records — they must never replace
// the whole list, otherwise a confirmed sync collapses it to one row.
const mergePartialRecordsById = <T extends { id: string }>(current: T[], incoming: T[]): T[] => {
    const merged = new Map(current.map(record => [record.id, record]));
    for (const record of incoming) {
        merged.set(record.id, record);
    }
    return [...merged.values()];
};

// Cache events can arrive in the same React batch. Read each pending update
// immediately while keeping storage writes outside React state updaters.
function useTrackedState<T>(initial: T) {
    const [value, setValue] = useState(initial);
    const latest = useRef(value);
    const set = useCallback((action: React.SetStateAction<T>) => {
        const next = typeof action === 'function' ? (action as (previous: T) => T)(latest.current) : action;
        latest.current = next;
        setValue(next);
    }, []);
    return [value, set, latest] as const;
}

const EstimateHistory = lazy(() => import('./components/EstimateHistory'));
const EstimateEditor = lazy(() => import('./components/EstimateEditor'));
const Prices = lazy(() => import('./components/Prices'));
const Works = lazy(() => import('./components/Works'));
const Bundles = lazy(() => import('./components/Bundles'));
const HouseCalculator = lazy(() => import('./components/HouseCalculator'));
const Analytics = lazy(() => import('./components/Analytics'));
const Cutting = lazy(() => import('./components/Cutting'));
const Wiki = lazy(() => import('./components/Wiki'));
const EstimateSectionsSettings = lazy(() => import('./components/EstimateSectionsSettings'));
const CommandPalette = lazy(() => import('./components/CommandPalette'));

const AUTOSAVE_DELAY_MS = 8000;


type SaveMode = 'overwrite' | 'new';
type EditorDestination =
    | { kind: 'view'; view: View }
    | { kind: 'edit'; id: string }
    | { kind: 'create'; draft?: Estimate };
type SaveDialog = { kind: 'unsaved' | 'options'; destination: EditorDestination };
type WorksRead = 'available' | 'snapshot';

const historyDestination: EditorDestination = { kind: 'view', view: View.HISTORY };
const initialLoadedFlags = { estimates: false, templates: false, materials: false, works: false, bundles: false };

const RECOVERY_STORAGE_KEY = 'kmobn:recoveryRequired';
const OFFLINE_MODE_KEY = 'kmobn:offlineMode';
const hasRecoveryFlagInUrl = (): boolean => {
    if (typeof window === 'undefined') return false;
    const combined = `${window.location.search}${window.location.hash}`.toLowerCase();
    return combined.includes('type=recovery');
};

type SyncState = { visible: boolean; message: string; type: 'success' | 'error' | 'info' };
type EditorValidationState = ReturnType<typeof validateEstimate> | null;

type UiState = {
    view: View;
    sync: SyncState;
    showPasswordRecoveryModal: boolean;
    showLoginModal: boolean;
    showPdfStyleModal: boolean;
    showContractNameModal: boolean;
    saveDialog: SaveDialog | null;
    showCommandPalette: boolean;
    aiGenerationRequest: number;
};

type AuthState = {
    supabaseUser: User | null;
    subscription: UserSubscription | null;
    subscriptionLoading: boolean;
    recoveryRequired: boolean;
    recoveryPassword: string;
    recoverySubmitting: boolean;
};

type EditorState = {
    currentEstimate: Estimate | null;
    pendingExportEstimate: Estimate | null;
    editorValidationResult: EditorValidationState;
    session: number;
    newChain: boolean;
    editorDraft: Estimate | null;
};

type SaveState = {
    isSaving: boolean;
    lastSaved: Date | null;
    saveError: string | null;
};

const formatOfflineSyncError = (change: PendingChange | undefined): string | null => {
    if (!change?.lastError) return null;
    const target = `${change.table}/${change.recordId}`;
    if (/OFFLINE_RECORD_CONFLICT/i.test(change.lastError)) {
        return `Конфликт данных (${target}). Локальная версия сохранена на устройстве; выберите, какую версию оставить после обновления данных.`;
    }
    if (/authentication required|not authenticated|42501/i.test(change.lastError)) {
        return `Для отправки ${target} требуется снова войти в аккаунт.`;
    }
    return `${target}: ${change.lastError}`;
};


const initialSyncState: SyncState = { visible: false, message: '', type: 'info' };

const initialUiState: UiState = {
    view: View.HISTORY,
    sync: initialSyncState,
    showPasswordRecoveryModal: false,
    showLoginModal: false,
    showPdfStyleModal: false,
    showContractNameModal: false,
    saveDialog: null,
    showCommandPalette: false,
    aiGenerationRequest: 0,
};

const initialEditorState: EditorState = {
    currentEstimate: null,
    pendingExportEstimate: null,
    editorValidationResult: null,
    session: 0,
    newChain: true,
    editorDraft: null,
};

const initialSaveState: SaveState = {
    isSaving: false,
    lastSaved: null,
    saveError: null,
};

const createInitialAuthState = (): AuthState => ({
    supabaseUser: typeof navigator !== 'undefined' && !navigator.onLine ? getOfflineUser() : null,
    subscription: null,
    subscriptionLoading: false,
    recoveryRequired: (() => {
        try {
            return localStorage.getItem(RECOVERY_STORAGE_KEY) === 'true' || hasRecoveryFlagInUrl();
        } catch {
            return hasRecoveryFlagInUrl();
        }
    })(),
    recoveryPassword: '',
    recoverySubmitting: false,
});

const App: React.FC = () => {
    const useSupabaseAuth = isSupabaseConfigured();
    const accessMessage = clientAccessMessage(useSupabaseAuth, hasOpenRouterKey());
    const [authState, setAuthState] = useState(createInitialAuthState);
    const [uiState, setUiState] = useState(initialUiState);
    const [editorState, setEditorState] = useState(initialEditorState);
    const [saveState, setSaveState] = useState(initialSaveState);
    const [offlineModeRaw, setOfflineModeRaw] = useState(() => {
        try { return localStorage.getItem(OFFLINE_MODE_KEY) === 'true'; } catch { return false; }
    });
    const setOfflineMode = useCallback((value: boolean) => {
        setOfflineModeRaw(value);
        try {
            if (value) {
                localStorage.setItem(OFFLINE_MODE_KEY, 'true');
            } else {
                localStorage.removeItem(OFFLINE_MODE_KEY);
            }
        } catch { /* ignore */ }
    }, []);
    const offlineSync = useOfflineSync(authState.supabaseUser?.id ?? null);
    const {
        supabaseUser,
        subscription,
        subscriptionLoading,
        recoveryRequired,
        recoveryPassword,
        recoverySubmitting,
    } = authState;
    const {
        view,
        sync,
        showPasswordRecoveryModal,
        showLoginModal,
        showPdfStyleModal,
        showContractNameModal,
        saveDialog,
        showCommandPalette,
        aiGenerationRequest,
    } = uiState;
    const {
        currentEstimate,
        pendingExportEstimate,
        editorValidationResult,
        session: editorSession,
        newChain,
        editorDraft,
    } = editorState;
    const {
        isSaving,
        lastSaved,
        saveError,
    } = saveState;
    const setSupabaseUser = useCallback((v: React.SetStateAction<User | null>) => setAuthState(p => ({ ...p, supabaseUser: typeof v === 'function' ? (v as (prev: User | null) => User | null)(p.supabaseUser) : v })), []);
    const setSubscription = useCallback((v: React.SetStateAction<UserSubscription | null>) => setAuthState(p => ({ ...p, subscription: typeof v === 'function' ? (v as (prev: UserSubscription | null) => UserSubscription | null)(p.subscription) : v })), []);
    const setSubscriptionLoading = useCallback((v: React.SetStateAction<boolean>) => setAuthState(p => ({ ...p, subscriptionLoading: typeof v === 'function' ? (v as (prev: boolean) => boolean)(p.subscriptionLoading) : v })), []);
    const setRecoveryRequired = useCallback((v: React.SetStateAction<boolean>) => setAuthState(p => ({ ...p, recoveryRequired: typeof v === 'function' ? (v as (prev: boolean) => boolean)(p.recoveryRequired) : v })), []);
    const setRecoveryPassword = useCallback((v: React.SetStateAction<string>) => setAuthState(p => ({ ...p, recoveryPassword: typeof v === 'function' ? (v as (prev: string) => string)(p.recoveryPassword) : v })), []);
    const setRecoverySubmitting = useCallback((v: React.SetStateAction<boolean>) => setAuthState(p => ({ ...p, recoverySubmitting: typeof v === 'function' ? (v as (prev: boolean) => boolean)(p.recoverySubmitting) : v })), []);
    const setView = useCallback((v: React.SetStateAction<View>) => setUiState(p => ({ ...p, view: typeof v === 'function' ? (v as (prev: View) => View)(p.view) : v })), []);
    const setSync = useCallback((v: React.SetStateAction<SyncState>) => setUiState(p => ({ ...p, sync: typeof v === 'function' ? (v as (prev: SyncState) => SyncState)(p.sync) : v })), []);
    // One wrapper for every auto-hiding sync-banner message: same surface
    // (sync state, not toast) and per-call duration as before. Returns the
    // hide timer so effect call sites can still clear it on teardown.
    const showSyncStatus = useCallback((message: string, type: SyncState['type'], durationMs: number): ReturnType<typeof setTimeout> => {
        setSync({ visible: true, message, type });
        return setTimeout(() => setSync(s => ({ ...s, visible: false })), durationMs);
    }, [setSync]);
    const setShowPasswordRecoveryModal = useCallback((v: React.SetStateAction<boolean>) => setUiState(p => ({ ...p, showPasswordRecoveryModal: typeof v === 'function' ? (v as (prev: boolean) => boolean)(p.showPasswordRecoveryModal) : v })), []);
    const setShowLoginModal = useCallback((v: React.SetStateAction<boolean>) => setUiState(p => ({ ...p, showLoginModal: typeof v === 'function' ? (v as (prev: boolean) => boolean)(p.showLoginModal) : v })), []);
    const setShowPdfStyleModal = useCallback((v: React.SetStateAction<boolean>) => setUiState(p => ({ ...p, showPdfStyleModal: typeof v === 'function' ? (v as (prev: boolean) => boolean)(p.showPdfStyleModal) : v })), []);
    const setShowContractNameModal = useCallback((v: React.SetStateAction<boolean>) => setUiState(p => ({ ...p, showContractNameModal: typeof v === 'function' ? (v as (prev: boolean) => boolean)(p.showContractNameModal) : v })), []);
    const setSaveDialog = useCallback((dialog: SaveDialog | null) => setUiState(p => ({ ...p, saveDialog: dialog })), []);
    const setShowCommandPalette = useCallback((v: React.SetStateAction<boolean>) => setUiState(p => ({ ...p, showCommandPalette: typeof v === 'function' ? (v as (prev: boolean) => boolean)(p.showCommandPalette) : v })), []);
    // Экшен контекста EstimateContext.actions.onRequestAiGeneration: счётчик
    // запросов, который редактор слушает и открывает свою AI-модалку.
    const requestAiGeneration = useCallback(() => setUiState(p => ({ ...p, aiGenerationRequest: p.aiGenerationRequest + 1 })), []);
    const setCurrentEstimate = useCallback((v: React.SetStateAction<Estimate | null>) => setEditorState(p => ({ ...p, currentEstimate: typeof v === 'function' ? (v as (prev: Estimate | null) => Estimate | null)(p.currentEstimate) : v })), []);
    const setPendingExportEstimate = useCallback((v: React.SetStateAction<Estimate | null>) => setEditorState(p => ({ ...p, pendingExportEstimate: typeof v === 'function' ? (v as (prev: Estimate | null) => Estimate | null)(p.pendingExportEstimate) : v })), []);
    const setEditorValidationResult = useCallback((v: React.SetStateAction<EstimateValidationResult | null>) => setEditorState(p => ({ ...p, editorValidationResult: typeof v === 'function' ? (v as (prev: EstimateValidationResult | null) => EstimateValidationResult | null)(p.editorValidationResult) : v })), []);
    const editorRef = useRef<EstimateEditorHandle>(null);
    const editorDirtyRef = useRef(false);
    const handleDirtyChange = useCallback((dirty: boolean) => { editorDirtyRef.current = dirty; }, []);
    const confirmingSave = useRef(false);
    const [savingDraft, setSavingDraft] = useState(false);
    const navigationRequest = useRef(0);
    const setEditorDraft = useCallback((v: React.SetStateAction<Estimate | null>) => setEditorState(p => ({ ...p, editorDraft: typeof v === 'function' ? (v as (prev: Estimate | null) => Estimate | null)(p.editorDraft) : v })), []);
    // Keystroke-level draft mirror: the editor pushes every edit here without
    // re-rendering App; the editorDraft state is synced from the ref only when
    // a modal that reads it is about to open.
    const editorDraftRef = useRef<Estimate | null>(null);
    const setIsSaving = useCallback((v: React.SetStateAction<boolean>) => setSaveState(p => ({ ...p, isSaving: typeof v === 'function' ? (v as (prev: boolean) => boolean)(p.isSaving) : v })), []);
    const setLastSaved = useCallback((v: React.SetStateAction<Date | null>) => setSaveState(p => ({ ...p, lastSaved: typeof v === 'function' ? (v as (prev: Date | null) => Date | null)(p.lastSaved) : v })), []);
    const setSaveError = useCallback((v: React.SetStateAction<string | null>) => setSaveState(p => ({ ...p, saveError: typeof v === 'function' ? (v as (prev: string | null) => string | null)(p.saveError) : v })), []);
    const handleEnterOfflineMode = useCallback(() => {
        if (!useSupabaseAuth) {
            setShowLoginModal(false);
            setOfflineMode(true);
            return;
        }
        const rememberedUser = getOfflineUser();
        if (!rememberedUser) {
            setOfflineMode(false);
            setShowLoginModal(true);
            return;
        }
        setSupabaseUser(rememberedUser);
        setShowLoginModal(false);
        setOfflineMode(true);
    }, [setOfflineMode, setShowLoginModal, setSupabaseUser, useSupabaseAuth]);
    const recoveryIntent = recoveryRequired || hasRecoveryFlagInUrl();
    const isAuthenticated = useMemo(() => {
        return (Boolean(supabaseUser) || (!useSupabaseAuth && offlineModeRaw)) && !recoveryIntent;
    }, [supabaseUser, offlineModeRaw, recoveryIntent, useSupabaseAuth]);
    const entryUser = !isAuthenticated && useSupabaseAuth ? getOfflineUser() : null;
    const offlineEntry = useOfflineEntry(entryUser?.id ?? null, useSupabaseAuth);
    const displayName = useMemo(() => {
        if (supabaseUser) {
            const meta = supabaseUser.user_metadata as Record<string, string | undefined> | undefined;
            return (
                meta?.full_name ||
                meta?.name ||
                supabaseUser.email ||
                supabaseUser.phone ||
                'Пользователь'
            );
        }
        return null;
    }, [supabaseUser]);
    const [estimates, setEstimates, estimatesRef] = useTrackedState<Estimate[]>([]);
    const isEditorDraftLatestVersion = useMemo(() => {
        if (!editorDraft || newChain) return true;
        const chain = estimates.filter(item => String(item.estimateNumber) === String(editorDraft.estimateNumber));
        if (chain.length === 0) return true;
        const latest = chain.reduce((current, item) => item.version > current.version ? item : current);
        return latest.id === editorDraft.id;
    }, [editorDraft, estimates, newChain]);
    const [templates, setTemplates, templatesRef] = useTrackedState<ProjectTemplate[]>([]);
    const [materials, setMaterials, materialsRef] = useTrackedState<Material[]>([]);
    const [works, setWorks, worksRef] = useTrackedState<Work[]>([]);
    const [bundles, setBundles, bundlesRef] = useTrackedState<WorkBundle[]>([]);
    const [sectionsDocument, setSectionsDocument] = useState<EstimateSectionsDocument>(() => createEstimateSectionsDocument('local'));
    const [sectionsLoading, setSectionsLoading] = useState(true);
    const [sectionsError, setSectionsError] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [loadedFlags, setLoadedFlags, loadedFlagsRef] = useTrackedState(initialLoadedFlags);
    const pendingWorksLoads = useRef<Partial<Record<WorksRead, Promise<Work[] | null>>>>({});
    const invalidateLoadedTables = useCallback(() => {
        pendingWorksLoads.current = {};
        setLoadedFlags(initialLoadedFlags);
    }, [setLoadedFlags]);
    const [wikiLoaded, setWikiLoaded] = useState(false);
    const [dataHashes, setDataHashes, dataHashesRef] = useTrackedState<Record<string, string>>({});
    const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
    const [isOfflineChangesOpen, setIsOfflineChangesOpen] = useState(false);
    const [appUpdateInfo, setAppUpdateInfo] = useState<{ version: string } | null>(null);
    const [appUpdateDownloaded, setAppUpdateDownloaded] = useState(false);
    const [appUpdateDownloading, setAppUpdateDownloading] = useState(false);
    const [appUpdateProgress, setAppUpdateProgress] = useState<UpdateDownloadProgress | null>(null);
    const [restoreArchivedOnSave, setRestoreArchivedOnSave] = useState(true);
    const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const autosaveSuppressedRef = useRef(false);
    const didHydrateRef = useRef(false);
    const saveInFlightRef = useRef(false);
    const saveQueuedRef = useRef(false);
    const savedIndicatorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const legacyPromptedRef = useRef<string | null>(null);

    // Dirty flags: track which data actually changed since last save
    const dirtyTablesRef = useRef<Record<string, boolean>>({
        estimates: false,
        materials: false,
        works: false,
        bundles: false,
    });

    const needsReload = useCallback((key: string, data: unknown): boolean => {
        const currentHash = memoizedFingerprint(data);
        const savedHash = dataHashes[key];
        return savedHash !== currentHash;
    }, [dataHashes]);

    // Shared tail for estimate list updates (cache events and history load):
    // normalize version chains, then persist only when normalization changed
    // something.
    const applyNormalizedEstimates = useCallback((incoming: Estimate[]): Promise<void> => {
        const { normalized, changed } = normalizeEstimateChains(incoming);
        setEstimates(normalized);
        return changed ? saveEstimates(normalized) : Promise.resolve();
    }, [setEstimates]);

    const handleCacheUpdate = useCallback((detail: { key: CacheTableKey; data: unknown[]; partial?: boolean }) => {
        if (detail.key === 'estimate_sections') {
            const loaded = detail.data[0] as EstimateSectionsDocument | undefined;
            if (supabaseUser && loaded?.id === supabaseUser.id) setSectionsDocument(normalizeEstimateSectionsDocument(loaded, supabaseUser.id));
            return;
        }

        const previousHash = dataHashesRef.current[detail.key];
        // The initial load reads the whole table including confirmations.
        if (detail.partial && previousHash === undefined) return;

        const resolveUpdate = <T extends { id: string },>(current: T[]): T[] =>
            detail.partial ? mergePartialRecordsById(current, detail.data as T[]) : detail.data as T[];
        const acceptUpdate = (next: unknown[]): boolean => {
            const nextHash = memoizedFingerprint(next);
            if (previousHash === nextHash) return false;
            setLoadedFlags(prev => ({ ...prev, [detail.key]: true }));
            setDataHashes(prev => ({ ...prev, [detail.key]: nextHash }));
            return true;
        };
        const updateCatalog = <T extends { id: string },>(current: T[], set: (next: T[]) => void) => {
            const next = resolveUpdate(current);
            if (acceptUpdate(next)) set(next);
        };

        switch (detail.key) {
            case 'estimates': {
                if (saveInFlightRef.current) return;
                const next = resolveUpdate(estimatesRef.current);
                if (acceptUpdate(next)) void applyNormalizedEstimates(next);
                return;
            }
            case 'templates':
                updateCatalog(templatesRef.current, setTemplates);
                return;
            case 'materials':
                updateCatalog(materialsRef.current, setMaterials);
                return;
            case 'works':
                updateCatalog(worksRef.current, setWorks);
                return;
            case 'bundles':
                updateCatalog(bundlesRef.current, setBundles);
                return;
        }
    }, [applyNormalizedEstimates, bundlesRef, dataHashesRef, estimatesRef, materialsRef, setBundles, setDataHashes, setLoadedFlags, setMaterials, setTemplates, setWorks, supabaseUser, templatesRef, worksRef]);

    useEffect(() => {
        let active = true;
        if (!supabaseUser) {
            setSectionsDocument(createEstimateSectionsDocument('local'));
            setSectionsLoading(false);
            return;
        }
        setSectionsLoading(true);
        setSectionsError(null);
        void loadEstimateSections().then(documents => {
            if (!active) return;
            // Дубль защиты обработчика кэша: чужой документ аккаунта не принимается.
            const loaded = documents[0];
            if (loaded && loaded.id !== supabaseUser.id) return;
            setSectionsDocument(normalizeEstimateSectionsDocument(loaded, supabaseUser.id));
        }).catch(error => {
            if (!active) return;
            console.error('Failed to load estimate sections:', error);
            setSectionsDocument(createEstimateSectionsDocument(supabaseUser.id));
            setSectionsError('Не удалось загрузить пользовательские разделы. Встроенные разделы доступны.');
        }).finally(() => {
            if (active) setSectionsLoading(false);
        });
        return () => { active = false; };
    }, [supabaseUser, offlineSync.workspaceVersion]);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const handler = (event: Event) => {
            const custom = event as CustomEvent;
            const detail = custom.detail as { key: CacheTableKey; data: unknown[]; partial?: boolean } | undefined;
            if (!detail || !detail.key || !Array.isArray(detail.data)) return;
            handleCacheUpdate(detail);
        };
        window.addEventListener('kmobn:cache-update', handler as EventListener);
        return () => window.removeEventListener('kmobn:cache-update', handler as EventListener);
    }, [handleCacheUpdate]);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const handler = () => {
            invalidateLoadedTables();
            setWikiLoaded(false);
        };
        window.addEventListener('kmobn:data-imported', handler);
        return () => window.removeEventListener('kmobn:data-imported', handler);
    }, [invalidateLoadedTables]);


    useEffect(() => {
        if (!supabaseUser) {
            setSubscription(null);
            setSubscriptionLoading(false);
            return;
        }

        let isMounted = true;
        setSubscriptionLoading(true);

        const loadSubscription = async (retries = 2) => {
            try {
                const data = await getUserSubscription(supabaseUser.id);
                if (!isMounted) return;
                if (!data && retries > 0) {
                    // Retry after a short delay if no data returned
                    setTimeout(() => {
                        if (isMounted) void loadSubscription(retries - 1);
                    }, 2000);
                    return;
                }
                if (!data) {
                    setSubscription(null);
                    setSubscriptionLoading(false);
                    return;
                }

                const normalized = normalizeSubscriptionUsage(data);
                setSubscription(normalized.subscription);
                setSubscriptionLoading(false);

                if (Object.keys(normalized.updates).length > 0) {
                    void updateUserSubscription(supabaseUser.id, normalized.updates);
                }
            } catch (err) {
                console.error('Failed to load subscription:', err);
                if (retries > 0) {
                    setTimeout(() => {
                        if (isMounted) void loadSubscription(retries - 1);
                    }, 2000);
                } else {
                    if (!isMounted) return;
                    // Keep subscriptionLoading true — AI usage stays optimistic until the first load
                }
            }
        };

        void loadSubscription();

        // Periodic refresh every 60 seconds to keep the AI usage counter fresh
        const pollInterval = setInterval(() => {
            if (isMounted) void loadSubscription(0);
        }, 60_000);

        return () => {
            isMounted = false;
            clearInterval(pollInterval);
        };
    }, [supabaseUser, setSubscription, setSubscriptionLoading]);

    const handleGoogleLogin = useCallback(async () => {
        if (!supabase) {
            throw new Error('Supabase не настроен для входа через Google');
        }
        if (!navigator.onLine) {
            throw new Error('Для входа через Google нужен интернет');
        }

        const isElectron = !!window.electronAPI?.isElectron;
        const redirectTo = isElectron
            ? 'karkasmaster://auth-callback'
            : (import.meta.env.VITE_AUTH_REDIRECT_URL as string) ||
              (import.meta.env.VITE_SITE_URL as string) ||
              window.location.origin;

        const { data, error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo,
                skipBrowserRedirect: isElectron,
            },
        });
        if (error) {
            throw new Error(error.message);
        }
        if (isElectron && data?.url) {
            await window.electronAPI?.openExternal?.(data.url);
        }
    }, []);

    const handleEmailLogin = useCallback(async (email: string, password: string) => {
        if (!supabase) {
            throw new Error('Supabase не настроен для входа по email');
        }
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
            const message = error.message?.toLowerCase().includes('invalid login credentials')
                ? 'Неверные данные'
                : error.message;
            throw new Error(message);
        }
    }, []);

    const handleEmailSignup = useCallback(async (payload: { name: string; email: string; password: string; phone?: string }) => {
        if (!supabase) {
            throw new Error('Supabase не настроен для регистрации');
        }
        const redirectTo =
            (import.meta.env.VITE_AUTH_REDIRECT_URL as string) ||
            (import.meta.env.VITE_SITE_URL as string) ||
            window.location.origin;
        const { error } = await supabase.auth.signUp({
            email: payload.email,
            password: payload.password,
            options: {
                emailRedirectTo: redirectTo,
                data: {
                    full_name: payload.name,
                    phone: payload.phone,
                },
            },
        });
        if (error) {
            throw new Error(error.message);
        }
    }, []);

    const handleResetPassword = useCallback(async (email: string) => {
        if (!supabase) {
            throw new Error('Supabase не настроен для восстановления пароля');
        }
        const redirectTo =
            (import.meta.env.VITE_AUTH_REDIRECT_URL as string) ||
            (import.meta.env.VITE_SITE_URL as string) ||
            window.location.origin;
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo,
        });
        if (error) {
            throw new Error(error.message);
        }
    }, []);

    const handleOpenPasswordChange = useCallback(() => {
        setShowPasswordRecoveryModal(true);
    }, [setShowPasswordRecoveryModal]);

    const handleLogout = useCallback(async () => {
        try {
            if (supabase) {
                await supabase.auth.signOut();
            }
        } catch (error) {
            console.error('Supabase signOut error:', error);
        }
        setSupabaseUser(null);
        clearOfflineUser();
        setOfflineMode(false);
        setEstimates([]);
        setTemplates([]);
        setMaterials([]);
        setWorks([]);
        setBundles([]);
        setSectionsDocument(createEstimateSectionsDocument('local'));
        invalidateLoadedTables();
        setDataHashes({});
        setRecoveryRequired(false);
        try {
            localStorage.removeItem(RECOVERY_STORAGE_KEY);
        } catch {
        }
    }, [invalidateLoadedTables, setOfflineMode, setRecoveryRequired, setSupabaseUser, setBundles, setDataHashes, setEstimates, setMaterials, setTemplates, setWorks]);

    useEffect(() => {
        const sb = supabase;
        if (!sb || !useSupabaseAuth) return;

        let isMounted = true;

        const markRecoveryRequired = () => {
            setRecoveryRequired(true);
            try {
                localStorage.setItem(RECOVERY_STORAGE_KEY, 'true');
            } catch {
                // ignore
            }
        };

        const clearRecoveryRequired = () => {
            setRecoveryRequired(false);
            try {
                localStorage.removeItem(RECOVERY_STORAGE_KEY);
            } catch {
                // ignore
            }
        };

        const clearRecoveryFlag = () => {
            if (typeof window === 'undefined') return;
            const url = new URL(window.location.href);
            if (url.hash) {
                url.hash = '';
            }
            if (url.searchParams.get('type') === 'recovery') {
                url.searchParams.delete('type');
                url.searchParams.delete('token');
                url.searchParams.delete('redirect_to');
            }
            window.history.replaceState({}, document.title, url.toString());
        };

        const validateOnlineSession = async () => {
            if (!navigator.onLine) return;
            const { data: sessionData, error: sessionError } = await sb.auth.getSession();
            if (sessionError) throw sessionError;
            if (!sessionData.session) {
                clearOfflineUser();
                setSupabaseUser(null);
                setOfflineMode(false);
                return;
            }
            const { data: userData, error: userError } = await sb.auth.getUser();
            if (userError || !userData.user) {
                const status = Number((userError as { status?: unknown } | null)?.status);
                if (status === 401 || status === 403) {
                    clearOfflineUser();
                    setSupabaseUser(null);
                    setOfflineMode(false);
                    return;
                }
                throw userError ?? new Error('Не удалось подтвердить online-сессию');
            }
            rememberOfflineUser(userData.user);
            setSupabaseUser(userData.user);
            setOfflineMode(false);
        };

        const initSession = async () => {
            try {
                const { data, error } = await sb.auth.getSession();
                if (error) {
                    console.error('Supabase getSession error:', error);
                    throw error;
                }
                if (!isMounted) return;
                if (data.session?.user) {
                    if (navigator.onLine) {
                        await validateOnlineSession();
                    } else {
                        rememberOfflineUser(data.session.user);
                        setSupabaseUser(data.session.user);
                        setOfflineMode(true);
                    }
                } else {
                    clearRecoveryRequired();
                    if (!navigator.onLine) {
                        const rememberedUser = getOfflineUser();
                        setSupabaseUser(rememberedUser);
                        setOfflineMode(Boolean(rememberedUser));
                    } else {
                        clearOfflineUser();
                        setSupabaseUser(null);
                        setOfflineMode(false);
                    }
                }
                if (data.session?.user && hasRecoveryFlagInUrl()) {
                    setShowPasswordRecoveryModal(true);
                    markRecoveryRequired();
                    clearRecoveryFlag();
                }
                return;
            } catch {
                const cachedUser = getOfflineUser();
                if (cachedUser) {
                    if (!isMounted) return;
                    setSupabaseUser(cachedUser);
                    setOfflineMode(true);
                    return;
                }
            }
            if (!isMounted) return;
            setSupabaseUser(null);
            setOfflineMode(false);
        };

        void initSession();
        const handleOnlineSessionValidation = () => {
            void validateOnlineSession().catch(error => {
                console.error('Online session validation failed:', error);
                const rememberedUser = getOfflineUser();
                setSupabaseUser(rememberedUser);
                setOfflineMode(Boolean(rememberedUser));
            });
        };
        window.addEventListener('online', handleOnlineSessionValidation);

        const { data } = sb.auth.onAuthStateChange((event, session) => {
            if (!session?.user && !navigator.onLine) {
                const rememberedUser = getOfflineUser();
                setSupabaseUser(rememberedUser);
                setOfflineMode(Boolean(rememberedUser));
                return;
            }
            if (session?.user) {
                rememberOfflineUser(session.user);
            } else {
                clearOfflineUser();
            }
            setSupabaseUser(session?.user ?? null);
            setOfflineMode(session?.user ? !navigator.onLine : false);
            if (!session?.user) {
                clearRecoveryRequired();
            }
            const shouldRecover = hasRecoveryFlagInUrl();
            if (
                event === 'PASSWORD_RECOVERY' ||
                event === 'SIGNED_IN' ||
                (event === 'INITIAL_SESSION' && shouldRecover)
            ) {
                if (!shouldRecover && event === 'SIGNED_IN') {
                    return;
                }
                setShowPasswordRecoveryModal(true);
                markRecoveryRequired();
                clearRecoveryFlag();
            }
        });

        return () => {
            isMounted = false;
            window.removeEventListener('online', handleOnlineSessionValidation);
            data.subscription.unsubscribe();
        };
    }, [useSupabaseAuth, setRecoveryRequired, setShowPasswordRecoveryModal, setSupabaseUser, setOfflineMode]);

    // Handle OAuth callback from custom protocol (Electron)
    useEffect(() => {
        const authClient = supabase;
        if (!window.electronAPI?.onAuthCallback || !authClient) return;
        const handler = (url: string) => {
            try {
                const parsedUrl = new URL(url);
                const code = parsedUrl.searchParams.get('code');
                if (code) {
                    authClient.auth.exchangeCodeForSession(code).then(({ data, error }) => {
                        if (error) {
                            console.error('OAuth exchange error:', error);
                        } else if (data?.user) {
                            setSupabaseUser(data.user);
                            setOfflineMode(false);
                        }
                    });
                }
            } catch (e) {
                console.error('OAuth callback parse error:', e);
            }
        };
        window.electronAPI.onAuthCallback(handler);
    }, [useSupabaseAuth, setSupabaseUser, setOfflineMode]);

    useEffect(() => {
        if (recoveryIntent) {
            setShowPasswordRecoveryModal(true);
        }
    }, [recoveryIntent, setShowPasswordRecoveryModal]);

    useEffect(() => {
        if (!window.electronAPI?.isElectron) return;

        const handleUpdateAvailable = (info: { version: string }) => {
            setAppUpdateInfo(info);
            setAppUpdateDownloaded(false);
        };
        const handleDownloadProgress = (progress: UpdateDownloadProgress) => {
            setAppUpdateProgress(progress);
            setAppUpdateDownloading(true);
        };
        const handleUpdateDownloaded = (info: { version: string }) => {
            setAppUpdateInfo(info);
            setAppUpdateDownloaded(true);
            setAppUpdateDownloading(false);
            setAppUpdateProgress(null);
        };
        const handleUpdateNotAvailable = () => {
            setAppUpdateInfo(null);
            setAppUpdateDownloaded(false);
            setAppUpdateDownloading(false);
            setAppUpdateProgress(null);
        };
        const handleError = () => {
            setAppUpdateProgress(null);
            setAppUpdateDownloading(false);
        };

        window.electronAPI.onUpdateAvailable?.(handleUpdateAvailable);
        window.electronAPI.onUpdateDownloadProgress?.(handleDownloadProgress);
        window.electronAPI.onUpdateDownloaded?.(handleUpdateDownloaded);
        window.electronAPI.onUpdateNotAvailable?.(handleUpdateNotAvailable);
        window.electronAPI.onUpdateError?.(handleError);
    }, []);

    useEffect(() => {
        return setupAppUsageTracking();
    }, []);

    const handleUpdatePassword = useCallback(async () => {
        if (!supabase) return;
        if (!recoveryPassword) {
            showSyncStatus('Введите новый пароль', 'error', 3000);
            return;
        }
        setRecoverySubmitting(true);
        try {
            const { error } = await supabase.auth.updateUser({ password: recoveryPassword });
            if (error) {
                throw error;
            }
            setShowPasswordRecoveryModal(false);
            setRecoveryRequired(false);
            try {
                localStorage.removeItem(RECOVERY_STORAGE_KEY);
            } catch {
                // ignore
            }
            setRecoveryPassword('');
            showSyncStatus('Пароль обновлен. Войдите заново.', 'success', 4000);
            await supabase.auth.signOut();
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Ошибка обновления пароля';
            showSyncStatus(message, 'error', 4000);
        } finally {
            setRecoverySubmitting(false);
        }
    }, [recoveryPassword, setRecoveryPassword, setRecoveryRequired, setRecoverySubmitting, setShowPasswordRecoveryModal, showSyncStatus]);

    // Show toast after successful offline sync
    useEffect(() => {
        if (offlineSync.syncedCount > 0) {
            const timer = showSyncStatus(`Данные синхронизированы (${offlineSync.syncedCount})`, 'success', 4000);
            return () => clearTimeout(timer);
        }
    }, [offlineSync.syncedCount, showSyncStatus]);

    useEffect(() => {
        if (offlineSync.syncStatus !== 'error') return;
        const timer = showSyncStatus('Синхронизация не завершена. Изменения сохранены локально — повторите после восстановления связи.', 'error', 5000);
        return () => clearTimeout(timer);
    }, [offlineSync.syncStatus, showSyncStatus]);

    useEffect(() => {
        if (!supabaseUser || offlineSync.legacyPendingCount === 0) {
            legacyPromptedRef.current = null;
            return;
        }
        const promptKey = `${supabaseUser.id}:${offlineSync.legacyPendingCount}`;
        if (legacyPromptedRef.current === promptKey) return;
        legacyPromptedRef.current = promptKey;
        const accountLabel = supabaseUser.email || supabaseUser.phone || supabaseUser.id;
        const confirmed = window.confirm(
            `Найдены ${offlineSync.legacyPendingCount} несинхронизированных изменений старой версии. `
            + `Привязать их к профилю ${accountLabel}? Делайте это только для исходного профиля.`,
        );
        if (!confirmed) return;
        void offlineSync.claimLegacyChanges().then(migrated => {
            setSync({
                visible: true,
                message: `Старые локальные изменения подготовлены к синхронизации (${migrated}).`,
                type: 'success',
            });
        }).catch(error => {
            console.error('Legacy offline queue claim failed:', error);
            setSync({ visible: true, message: 'Не удалось подготовить старые локальные изменения.', type: 'error' });
        });
    }, [offlineSync, setSync, supabaseUser]);

    useEffect(() => {
        if (offlineSync.quarantinedErrorCount === 0) return;
        setSync({
            visible: true,
            message: `Обнаружены повреждённые или конфликтующие записи старой offline-очереди (${offlineSync.quarantinedErrorCount}). Они изолированы и не блокируют текущую работу.`,
            type: 'error',
        });
    }, [offlineSync.quarantinedErrorCount, setSync]);

    // A completed workspace refresh may update tables that had no local
    // outbox entries, so make the active view re-read its local snapshot too.
    const catalogOwner = useRef(supabaseUser?.id);
    useLayoutEffect(() => {
        if (catalogOwner.current !== supabaseUser?.id) {
            catalogOwner.current = supabaseUser?.id;
            ++navigationRequest.current;
            setWorks([]);
        }
        invalidateLoadedTables();
    }, [invalidateLoadedTables, offlineSync.workspaceVersion, setWorks, supabaseUser?.id]);

    const loadHistoryData = useCallback(async (showToast: boolean) => {
        if (loadedFlags.estimates && loadedFlags.templates) return;
        try {
            const [loadedEstimates, loadedTemplates] = await Promise.all([
                loadedFlags.estimates ? Promise.resolve(estimates) : loadEstimates(),
                loadedFlags.templates ? Promise.resolve(templates) : loadTemplates(),
            ]);
            if (loadedEstimates.length === 0) {
                setEstimates([]);
            } else {
                await applyNormalizedEstimates(loadedEstimates);
            }
            setTemplates(loadedTemplates || []);
            setLoadedFlags(prev => ({ ...prev, estimates: true, templates: true }));
            setDataHashes(prev => ({
                ...prev,
                estimates: memoizedFingerprint(loadedEstimates),
                templates: memoizedFingerprint(loadedTemplates || []),
            }));
            if (showToast) {
                showSyncStatus('Данные загружены', 'success', 3000);
            }
        } catch (error) {
            console.error('Failed to load history data:', error);
            setEstimates([]);
            setTemplates([]);
            if (showToast) {
                showSyncStatus('Ошибка загрузки данных', 'error', 5000);
            }
        } finally {
            setIsLoading(false);
        }
    }, [applyNormalizedEstimates, estimates, loadedFlags.estimates, loadedFlags.templates, showSyncStatus, templates, setDataHashes, setEstimates, setLoadedFlags, setTemplates]);

    const refreshHouseEstimates = useCallback(async (): Promise<Estimate[]> => {
        const loadedEstimates = await refreshEstimatesFromRemote();
        const { normalized } = normalizeEstimateChains(loadedEstimates);
        setEstimates(normalized);
        setLoadedFlags(previous => ({ ...previous, estimates: true }));
        setDataHashes(previous => ({ ...previous, estimates: memoizedFingerprint(loadedEstimates) }));
        return normalized;
    }, [setDataHashes, setEstimates, setLoadedFlags]);

    const loadMaterialsData = useCallback(async () => {
        if (loadedFlags.materials) return;
        try {
            const loaded = await loadMaterials();
            setMaterials(loaded || []);
            setLoadedFlags(prev => ({ ...prev, materials: true }));
            setDataHashes(prev => ({ ...prev, materials: memoizedFingerprint(loaded || []) }));
        } catch (error) {
            console.error('Failed to load materials:', error);
            setMaterials([]);
        }
    }, [loadedFlags.materials, setDataHashes, setLoadedFlags, setMaterials]);

    const loadWorksData = useCallback((mode: WorksRead = 'available'): Promise<Work[] | null> => {
        const requireSnapshot = mode === 'snapshot';
        if (!requireSnapshot && loadedFlagsRef.current.works) return Promise.resolve(worksRef.current);
        const loads = pendingWorksLoads.current;
        if (loads[mode]) return loads[mode];
        const other = requireSnapshot ? loads.available : loads.snapshot;
        const request = (async () => {
            if (other) {
                const loaded = await other;
                if (!requireSnapshot && loaded) return loaded;
                if (loads !== pendingWorksLoads.current) return null;
            }
            const loaded = await loadWorks({ requireSnapshot });
            if (loads !== pendingWorksLoads.current) return null;
            if (!requireSnapshot && loadedFlagsRef.current.works) return worksRef.current;
            setWorks(loaded);
            setLoadedFlags(prev => ({ ...prev, works: true }));
            setDataHashes(prev => ({ ...prev, works: memoizedFingerprint(loaded) }));
            return loaded;
        })().catch(() => null).finally(() => {
            delete loads[mode];
        });
        loads[mode] = request;
        return request;
    }, [loadedFlagsRef, setDataHashes, setLoadedFlags, setWorks, worksRef]);

    const loadBundlesData = useCallback(async () => {
        if (loadedFlags.bundles) return;
        try {
            const loaded = await loadBundles();
            setBundles(loaded || []);
            setLoadedFlags(prev => ({ ...prev, bundles: true }));
            setDataHashes(prev => ({ ...prev, bundles: memoizedFingerprint(loaded || []) }));
        } catch (error) {
            console.error('Failed to load bundles:', error);
            setBundles([]);
        }
    }, [loadedFlags.bundles, setBundles, setDataHashes, setLoadedFlags]);

    useEffect(() => {
        if (!isAuthenticated) return;
        const historyChanged = needsReload('estimates', estimates) || needsReload('templates', templates);
        const materialsChanged = needsReload('materials', materials);
        const worksChanged = needsReload('works', works);
        const bundlesChanged = needsReload('bundles', bundles);
        if (view === View.HISTORY) {
            if (!loadedFlags.estimates || !loadedFlags.templates || historyChanged) {
                void loadHistoryData(true);
            }
        }
        if (view === View.ANALYTICS) {
            if (!loadedFlags.estimates || !loadedFlags.templates || historyChanged) {
                void loadHistoryData(false);
            }
        }
        if (view === View.HOUSE_CALCULATOR) {
            if (
                !loadedFlags.estimates ||
                !loadedFlags.materials ||
                !loadedFlags.works ||
                historyChanged ||
                materialsChanged ||
                worksChanged
            ) {
                void Promise.all([loadHistoryData(false), loadMaterialsData(), loadWorksData()]);
            }
        }
        if (view === View.PRICES) {
            if (!loadedFlags.materials || materialsChanged) {
                void loadMaterialsData();
            }
        }
        if (view === View.WORKS) {
            if (!loadedFlags.works || worksChanged) {
                void loadWorksData();
            }
        }
        if (view === View.BUNDLES) {
            if (!loadedFlags.materials || !loadedFlags.works || !loadedFlags.bundles || materialsChanged || worksChanged || bundlesChanged) {
                void Promise.all([loadMaterialsData(), loadWorksData(), loadBundlesData()]);
            }
        }
        if (view === View.EDITOR) {
            if (
                !loadedFlags.estimates ||
                !loadedFlags.templates ||
                !loadedFlags.materials ||
                !loadedFlags.works ||
                !loadedFlags.bundles ||
                historyChanged ||
                materialsChanged ||
                worksChanged ||
                bundlesChanged
            ) {
                void Promise.all([loadHistoryData(false), loadMaterialsData(), loadWorksData(), loadBundlesData()]);
            }
        }
        if (view === View.WIKI && !wikiLoaded) {
            setWikiLoaded(true);
        }
    }, [bundles, estimates, isAuthenticated, loadBundlesData, loadHistoryData, loadMaterialsData, loadWorksData, loadedFlags.bundles, loadedFlags.estimates, loadedFlags.materials, loadedFlags.templates, loadedFlags.works, materials, needsReload, templates, view, wikiLoaded, works]);

    const saveAllToDatabase = useCallback(async () => {
        if (isLoading) return;
        if (autosaveSuppressedRef.current) return;

        if (saveInFlightRef.current) {
            saveQueuedRef.current = true;
            return;
        }

        saveInFlightRef.current = true;
        setIsSaving(true);
        setSaveError(null);

        try {
            const dirty = dirtyTablesRef.current;
            const tasks: Promise<void>[] = [];
            if (loadedFlags.estimates && dirty.estimates) tasks.push(saveEstimates(estimates));
            if (loadedFlags.materials && dirty.materials) tasks.push(saveMaterials(materials));
            if (loadedFlags.works && dirty.works) tasks.push(saveWorks(works));
            if (loadedFlags.bundles && dirty.bundles) tasks.push(saveBundles(bundles));
            if (!tasks.length) return;
            await Promise.all(tasks);
            // Reset dirty flags after successful save
            dirtyTablesRef.current = {
                estimates: false,
                materials: false,
                works: false,
                bundles: false,
            };
            const now = new Date();
            setLastSaved(now);
            if (savedIndicatorTimerRef.current) {
                clearTimeout(savedIndicatorTimerRef.current);
            }
            savedIndicatorTimerRef.current = setTimeout(() => {
                setLastSaved(null);
            }, 2000);
        } catch (error) {
            console.error('Failed to save data to database:', error);
            setSaveError('Ошибка сохранения');
        } finally {
            setIsSaving(false);
            saveInFlightRef.current = false;

            if (saveQueuedRef.current) {
                saveQueuedRef.current = false;
                void saveAllToDatabase();
            }
        }
    }, [bundles, estimates, isLoading, loadedFlags.bundles, loadedFlags.estimates, loadedFlags.materials, loadedFlags.works, materials, setIsSaving, setLastSaved, setSaveError, works]);

    const debouncedSaveAll = useDebouncedSave(saveAllToDatabase, AUTOSAVE_DELAY_MS);

    useEffect(() => {
        if (isLoading) return;
        if (!didHydrateRef.current) {
            didHydrateRef.current = true;
            return;
        }
        if (autosaveSuppressedRef.current) return;

        debouncedSaveAll();
    }, [bundles, debouncedSaveAll, estimates, isLoading, materials, works]);

    useEffect(() => {
        return () => {
            debouncedSaveAll.cancel();
            if (savedIndicatorTimerRef.current) {
                clearTimeout(savedIndicatorTimerRef.current);
            }
        };
    }, [debouncedSaveAll]);

    useEffect(() => {
        const handleBlur = () => {
            if (!isLoading) {
                debouncedSaveAll.flush();
            }
        };
        const handleVisibility = () => {
            if (document.visibilityState === 'hidden' && !isLoading) {
                debouncedSaveAll.flush();
            }
        };
        window.addEventListener('blur', handleBlur);
        document.addEventListener('visibilitychange', handleVisibility);
        return () => {
            window.removeEventListener('blur', handleBlur);
            document.removeEventListener('visibilitychange', handleVisibility);
        };
    }, [debouncedSaveAll, isLoading]);


    const goToView = useCallback((target: View) => {
        setView(target);
        if (target !== View.EDITOR) {
            setCurrentEstimate(null);
        }
    }, [setView, setCurrentEstimate]);


    const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info', duration = 3200) => {
        setSync({ visible: true, message, type });
        if (toastTimerRef.current) {
            clearTimeout(toastTimerRef.current);
        }
        if (duration > 0) {
            toastTimerRef.current = setTimeout(() => {
                setSync(s => ({ ...s, visible: false }));
            }, duration);
        }
    }, [setSync]);

    useEffect(() => {
        if (!useSupabaseAuth) return;
        const handleOnline = () => showToast('Соединение восстановлено', 'success');
        const handleOffline = () => {
            setOfflineMode(true);
            showToast('Нет соединения. Для синхронизации нужен интернет.', 'info', 0);
        };
        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);
        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, [showToast, setOfflineMode, useSupabaseAuth]);

    // Единственный глобальный хоткей приложения: Ctrl/Cmd+K открывает и закрывает
    // палитру команд. Правило клавиши дублирует isCommandPaletteShortcut из
    // CommandPalette.tsx (там оно покрыто тестом): статический импорт из этого
    // файла склеил бы ленивый чанк палитры с основным бандлом.
    useEffect(() => {
        const handlePaletteShortcut = (event: KeyboardEvent) => {
            if (event.altKey || event.shiftKey) return;
            if (!event.ctrlKey && !event.metaKey) return;
            if (event.key.toLowerCase() !== 'k') return;
            event.preventDefault();
            setUiState(p => p.saveDialog ? p : { ...p, showCommandPalette: !p.showCommandPalette });
        };
        window.addEventListener('keydown', handlePaletteShortcut);
        return () => {
            window.removeEventListener('keydown', handlePaletteShortcut);
        };
    }, []);

    useEffect(() => {
        return () => {
            if (toastTimerRef.current) {
                clearTimeout(toastTimerRef.current);
            }
        };
    }, []);

    const consumeAiLimit = useCallback(() => {
        if (!subscription || !supabaseUser) return;
        const next = incrementAiUsage(subscription);
        setSubscription(next);
        void updateUserSubscription(supabaseUser.id, {
            ai_requests_today: next.ai_requests_today ?? 0,
            last_ai_request_date: next.last_ai_request_date ?? null,
        });
    }, [subscription, supabaseUser, setSubscription]);

    const aiAccess = useMemo(() => ({
        canUseAi: true,
        remaining: null,
        onConsume: consumeAiLimit,
    }), [consumeAiLimit]);

    const {
        handleSaveEstimate,
        handleDeleteEstimate,
        handleDeleteEstimateVersion,
        handleDeleteVersionDuplicates,
        handleSetArchived,
        handleSaveAsTemplate,
        handleDeleteTemplate,
    } = useEstimateCrud({
        estimates,
        estimatesRef,
        setEstimates,
        setTemplates,
        setEditorValidationResult,
        setSync,
        showSyncStatus,
    });

    const beginEditor = useCallback((estimate: Estimate | null, isNew: boolean, validation: EditorValidationState = null) => {
        editorDraftRef.current = null;
        editorDirtyRef.current = false;
        setEditorState(previous => ({
            ...previous,
            currentEstimate: estimate,
            session: previous.session + 1,
            newChain: isNew,
            editorValidationResult: validation,
            editorDraft: null,
        }));
        goToView(View.EDITOR);
    }, [goToView]);

    const readEditorDraft = useCallback((): Estimate | null => {
        if (!editorRef.current) return null;
        editorRef.current.flushDraft();
        return editorDraftRef.current;
    }, []);

    const readSavedEstimate = useCallback(async (id: string, request: number): Promise<Estimate | null> => {
        const findSelected = () => estimatesRef.current.find(item => item.id === id);
        let selected = findSelected();
        if (selected?.status !== EstimateStatus.DRAFT || !selected.needsPriceUpdate) return selected ?? null;
        const catalog = await loadWorksData('snapshot');
        if (request !== navigationRequest.current) return null;
        if (!catalog) {
            showSyncStatus('Не удалось загрузить расценки работ. Повторите после загрузки справочника.', 'error', 4500);
            return null;
        }
        selected = findSelected();
        if (selected?.status !== EstimateStatus.DRAFT || !selected.needsPriceUpdate) return selected ?? null;
        const updated = recalculateEstimateWorkPrices(selected, catalog);
        setEstimates(current => current.map(item => item.id === id ? updated : item));
        return updated;
    }, [estimatesRef, loadWorksData, setEstimates, showSyncStatus]);

    const followDestination = useCallback(async (target: EditorDestination, request: number) => {
        if (target.kind === 'view') {
            goToView(target.view);
        } else if (target.kind === 'create') {
            beginEditor(target.draft ?? null, true);
        } else {
            const draftBefore = readEditorDraft();
            const selected = await readSavedEstimate(target.id, request);
            if (request !== navigationRequest.current || !selected) return;
            const draftAfter = editorDirtyRef.current && draftBefore ? readEditorDraft() : null;
            if (draftAfter && hashData(draftBefore) !== hashData(draftAfter)) {
                setSaveDialog({ kind: 'unsaved', destination: target });
                return;
            }
            beginEditor(selected, false);
        }
    }, [beginEditor, goToView, readEditorDraft, readSavedEstimate, setSaveDialog]);

    const requestDestination = useCallback((target: EditorDestination) => {
        if (confirmingSave.current) return;
        const request = ++navigationRequest.current;
        if (view === View.EDITOR) {
            if (target.kind === 'view' && target.view === View.EDITOR) return;
            if (target.kind === 'edit' && target.id === currentEstimate?.id) return;
            if (editorDirtyRef.current) {
                setSaveDialog({ kind: 'unsaved', destination: target });
                return;
            }
        }
        void followDestination(target, request);
    }, [currentEstimate?.id, followDestination, setSaveDialog, view]);

    const handleNavigationAttempt = useCallback((target: View) => requestDestination({ kind: 'view', view: target }), [requestDestination]);
    const handleBackToHistory = useCallback(() => requestDestination(historyDestination), [requestDestination]);
    const handleCreateNew = useCallback(() => requestDestination({ kind: 'create' }), [requestDestination]);
    const handleCreateFromDraft = useCallback((draft: Estimate) => requestDestination({ kind: 'create', draft }), [requestDestination]);
    const handleEditPendingEstimate = useCallback((id: string) => {
        requestDestination({ kind: 'edit', id });
        setIsOfflineChangesOpen(false);
    }, [requestDestination]);
    const handleEdit = useCallback((estimate: Estimate) => handleEditPendingEstimate(estimate.id), [handleEditPendingEstimate]);

    // Шов блока «Стоимость м² по комплектациям»: подтверждения пишутся патчем
    // ТОЛЬКО новых sqm-полей (sqmPackage/sqmAreaBase/sqmConfirmedAt) обычным путём
    // сохранения смет (outbox-first). Цены, площади и позиции не меняются.
    const handleUpdateSqmFields = useCallback((estimateId: string, patch: SqmFieldPatch) => {
        const updatedEstimates = estimates.map(item => (item.id === estimateId ? { ...item, ...patch } : item));
        void saveEstimates(updatedEstimates)
            .then(() => {
                setEstimates(updatedEstimates);
                setSync({ visible: true, message: 'Комплектация сохранена', type: 'success' });
                setTimeout(() => setSync(s => ({ ...s, visible: false })), 3000);
            })
            .catch((error) => {
                console.error('Failed to save sqm fields:', error);
                setSync({ visible: true, message: 'Не удалось сохранить комплектацию', type: 'error' });
                setTimeout(() => setSync(s => ({ ...s, visible: false })), 4000);
            });
    }, [estimates, setEstimates, setSync]);

    const handleOpenPendingTable = useCallback((table: CacheTableKey) => {
        const viewByTable: Partial<Record<CacheTableKey, View>> = {
            materials: View.PRICES,
            works: View.WORKS,
            bundles: View.BUNDLES,
            estimate_sections: View.SECTIONS,
        };
        const target = viewByTable[table];
        if (target == null) return;
        handleNavigationAttempt(target);
        setIsOfflineChangesOpen(false);
    }, [handleNavigationAttempt]);

    const applyEditorDraft = useCallback((draft: Estimate) => {
        const mirrored = { ...draft, sectionSnapshot: preserveEstimateSectionSnapshot(draft, sectionsDocument) };
        editorDraftRef.current = mirrored;
        return mirrored;
    }, [sectionsDocument]);

    const handleDraftChange = useCallback((draft: Estimate) => {
        applyEditorDraft(draft);
    }, [applyEditorDraft]);

    const closeSaveDialogs = useCallback(() => {
        setSaveDialog(null);
        setEditorDraft(null);
    }, [setEditorDraft, setSaveDialog]);

    const requestSave = useCallback((destination: EditorDestination) => {
        ++navigationRequest.current;
        const draft = editorRef.current?.prepareSave();
        if (!draft) {
            closeSaveDialogs();
            return;
        }
        setEditorDraft(applyEditorDraft(draft));
        setRestoreArchivedOnSave(true);
        setSaveDialog({ kind: 'options', destination });
    }, [applyEditorDraft, closeSaveDialogs, setEditorDraft, setSaveDialog]);

    const handleSaveRequest = useCallback(() => requestSave(historyDestination), [requestSave]);
    const handleConfirmSave = async (mode: SaveMode) => {
        if (!editorDraft || saveDialog?.kind !== 'options' || confirmingSave.current) return;
        confirmingSave.current = true;
        setSavingDraft(true);
        const request = ++navigationRequest.current;
        try {
            const saved = await handleSaveEstimate(editorDraft, mode, newChain, restoreArchivedOnSave);
            if (request !== navigationRequest.current) return;
            const target = saveDialog.destination;
            closeSaveDialogs();
            if (saved) {
                // Leave the saved form even if the chosen document's price list is unavailable.
                if (target.kind === 'edit') goToView(View.HISTORY);
                void followDestination(target, request);
            }
        } finally {
            confirmingSave.current = false;
            setSavingDraft(false);
        }
    };

    const handleUnsavedDiscard = () => {
        if (saveDialog?.kind !== 'unsaved') return;
        const target = saveDialog.destination;
        closeSaveDialogs();
        void followDestination(target, ++navigationRequest.current);
    };
    const handleSaveDialogKeyDown = (event: React.KeyboardEvent) => {
        if (event.key === 'Escape' && !confirmingSave.current) closeSaveDialogs();
    };

    const openPdfOptions = useCallback((estimate: Estimate, fromEditor: boolean) => {
        const validation = validateEstimate(estimate);
        if (validation.issues.length > 0) {
            if (fromEditor) setEditorValidationResult(validation);
            else beginEditor(estimate, false, validation);
            alert(
                `Перед PDF нужно исправить ошибки в смете.\n` +
                `Проблемных строк: ${validation.invalidItemIds.size}. Ошибок: ${validation.issues.length}.\n` +
                `Проблемные строки подсвечены в редакторе.`
            );
            return;
        }
        try {
            setPendingExportEstimate(toClientPdfEstimate(estimate));
        } catch (reason) {
            alert(reason instanceof Error ? reason.message : 'Проверьте данные сметы перед созданием PDF.');
            return;
        }
        setShowPdfStyleModal(true);
    }, [beginEditor, setEditorValidationResult, setPendingExportEstimate, setShowPdfStyleModal]);

    const handleGeneratePdf = useCallback(async (estimate: Estimate) => {
        const request = ++navigationRequest.current;
        const selected = await readSavedEstimate(estimate.id, request);
        if (selected && request === navigationRequest.current) openPdfOptions(selected, false);
    }, [openPdfOptions, readSavedEstimate]);

    const handleEditorPdf = useCallback(() => {
        ++navigationRequest.current;
        const draft = readEditorDraft();
        if (draft) openPdfOptions(draft, true);
    }, [openPdfOptions, readEditorDraft]);

    const handlePdfStyleSelect = useCallback(async (style: 'simple' | 'colored' | 'word-contract', title: string) => {
        if (!pendingExportEstimate) return;

        if (style === 'word-contract') {
            setShowPdfStyleModal(false);
            setShowContractNameModal(true);
            return;
        }
        
        try {
            if (style === 'simple') {
                await exportEstimatePdfPlain(pendingExportEstimate, title);
            } else {
                await exportEstimatePdfColored(pendingExportEstimate, materialsRef.current, title);
            }
        } catch (error) {
            console.error("PDF Generation Error:", error);
            alert("Не удалось сгенерировать PDF. Проверьте консоль для получения дополнительной информации.");
        } finally {
            setShowPdfStyleModal(false);
            setPendingExportEstimate(null);
        }
    }, [pendingExportEstimate, setPendingExportEstimate, setShowContractNameModal, setShowPdfStyleModal, materialsRef]);

    const handleContractNameConfirm = useCallback(async (contractName: string) => {
        if (!pendingExportEstimate) return;

        try {
            await exportContractPdf(pendingExportEstimate, contractName);
        } catch (error) {
            console.error('PDF Contract Generation Error:', error);
            alert('Не удалось сгенерировать PDF документ.');
        } finally {
            setShowContractNameModal(false);
            setPendingExportEstimate(null);
        }
    }, [pendingExportEstimate, setPendingExportEstimate, setShowContractNameModal]);

    const paletteCommands = useMemo<PaletteCommand[]>(() => {
        if (!showCommandPalette) return [];
        const navigationChildren: PaletteCommand[] = [
            { id: 'nav-history', label: 'Сметы', icon: <IconFileText aria-hidden="true" className="size-4" />, perform: () => handleNavigationAttempt(View.HISTORY) },
            { id: 'nav-house-calculator', label: 'Расчёт дома', icon: <IconHome aria-hidden="true" className="size-4" />, perform: () => handleNavigationAttempt(View.HOUSE_CALCULATOR) },
            { id: 'nav-prices', label: 'Материалы', icon: <IconTag aria-hidden="true" className="size-4" />, perform: () => handleNavigationAttempt(View.PRICES) },
            { id: 'nav-works', label: 'Работы', icon: <IconBriefcase aria-hidden="true" className="size-4" />, perform: () => handleNavigationAttempt(View.WORKS) },
            { id: 'nav-bundles', label: 'Комплекты', icon: <IconBriefcase aria-hidden="true" className="size-4" />, perform: () => handleNavigationAttempt(View.BUNDLES) },
            { id: 'nav-analytics', label: 'Аналитика', icon: <IconChartSquare aria-hidden="true" className="size-4" />, perform: () => handleNavigationAttempt(View.ANALYTICS) },
            { id: 'nav-cutting', label: 'Раскрой', icon: <IconLayers aria-hidden="true" className="size-4" />, perform: () => handleNavigationAttempt(View.CUTTING) },
            { id: 'nav-wiki', label: 'Wiki', icon: <IconBook aria-hidden="true" className="size-4" />, perform: () => handleNavigationAttempt(View.WIKI) },
            { id: 'nav-sections', label: 'Разделы смет', icon: <IconLayers aria-hidden="true" className="size-4" />, perform: () => handleNavigationAttempt(View.SECTIONS) },
        ];

        const estimateCommands: PaletteCommand[] = estimates.map(estimate => ({
            id: `estimate:${estimate.id}`,
            label: estimate.client ? estimate.client : 'Без клиента',
            hint: `Смета №${estimate.estimateNumber} · v${estimate.version}`,
            keywords: estimate.estimateNumber,
            icon: <IconDocument aria-hidden="true" className="size-4" />,
            perform: () => handleEditPendingEstimate(estimate.id),
        }));

        const activeEstimateCommands: PaletteCommand[] = view === View.EDITOR
            ? [
                {
                    id: 'export-pdf',
                    label: 'Экспорт PDF',
                    hint: 'Активная смета',
                    icon: <IconDocumentDownload aria-hidden="true" className="size-4" />,
                    perform: handleEditorPdf,
                },
                {
                    id: 'ai-generate',
                    label: 'AI-генерация',
                    hint: 'Активная смета',
                    icon: <IconStarsSparkles aria-hidden="true" className="size-4" />,
                    perform: requestAiGeneration,
                },
            ]
            : [];

        return [
            {
                id: 'create-new',
                label: 'Новая смета',
                icon: <IconPlus aria-hidden="true" className="size-4" />,
                perform: () => { handleCreateNew(); },
            },
            ...activeEstimateCommands,
            {
                id: 'navigate-sections',
                label: 'Перейти в раздел',
                icon: <IconChevronRight aria-hidden="true" className="size-4" />,
                hint: '9 разделов',
                perform: () => {},
                children: navigationChildren,
            },
            ...estimateCommands,
        ];
    }, [showCommandPalette, view, estimates, handleCreateNew, handleEditPendingEstimate, handleEditorPdf, handleNavigationAttempt, requestAiGeneration]);

    const markDraftEstimatesWithPriceChange = useCallback((params: { materialName?: string; workName?: string }) => {
        const { materialName, workName } = params;
        if (!materialName && !workName) return;

        // Match the way pricing matches: normalize both sides (case,
        // whitespace) so every draft with the same catalog name gets flagged.
        const normalizedMaterial = materialName ? normalizeKey(materialName) : '';
        const normalizedWork = workName ? normalizeKey(workName) : '';
        if (!normalizedMaterial && !normalizedWork) return;

        setEstimates(prevEstimates => {
            let changed = false;
            const nextEstimates = prevEstimates.map(estimate => {
                if (estimate.status !== EstimateStatus.DRAFT) return estimate;
                const hasMatch = estimate.items.some(item => {
                    if (normalizedMaterial && item.subgroup === EstimateSubgroup.MATERIALS && normalizeKey(item.name) === normalizedMaterial) {
                        return true;
                    }
                    if (normalizedWork && item.subgroup === EstimateSubgroup.WORKS && normalizeKey(item.name) === normalizedWork) {
                        return true;
                    }
                    return false;
                });
                if (!hasMatch || estimate.needsPriceUpdate) return estimate;
                changed = true;
                return { ...estimate, needsPriceUpdate: true };
            });
            if (changed) {
                dirtyTablesRef.current.estimates = true;
            }
            return nextEstimates;
        });
    }, [setEstimates]);

    // Allow services to upsert materials and notify UI without prop plumbing
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const normalize = (s: string) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

        const handler = (ev: any) => {
            const upserts: Material[] = Array.isArray(ev?.detail) ? ev.detail : [];
            if (!upserts.length) return;

            setMaterials(prev => {
                const next = [...prev];
                for (const up of upserts) {
                    if (!up) continue;
                    const idx = next.findIndex(m => m.id === up.id || normalize(m.name) === normalize(up.name));
                    if (idx >= 0) next[idx] = { ...next[idx], ...up };
                    else next.push(up);
                }
                return next;
            });

            for (const up of upserts) {
                if (up?.name && typeof up.price === 'number' && Number.isFinite(up.price)) {
                    markDraftEstimatesWithPriceChange({ materialName: up.name });
                }
            }
        };

        window.addEventListener('kmobn:materials-upsert', handler as any);
        return () => window.removeEventListener('kmobn:materials-upsert', handler as any);
    }, [markDraftEstimatesWithPriceChange, setMaterials]);

    const handleAddMaterial = useCallback(async (
        name: string,
        category: SectionId,
        price?: number,
        link?: string,
        boardSpec?: BoardSpec,
    ): Promise<Material | null> => {
        const normalizedInput = normalizeKey(name);
        const existing = materialsRef.current.find(m => normalizeKey(m.name) === normalizedInput);

        if (existing) {
            const confirmed = window.confirm(
                `Материал «${existing.name}» уже существует (цена: ${existing.price} ₽).\n\nОбновить цену вместо создания дубликата?`
            );
            if (confirmed) {
                const updated = { ...existing, price: price ?? existing.price, link: link ?? existing.link, boardSpec: boardSpec ?? existing.boardSpec, lastUpdated: new Date().toISOString() };
                try {
                    await updateMaterial(updated);
                    setMaterials(prev => prev.map(m => m.id === existing.id ? updated : m));
                    markDraftEstimatesWithPriceChange({ materialName: existing.name });
                    return updated;
                } catch (error) {
                    console.error('Failed to update material:', error);
                    alert('Не удалось обновить материал.');
                    return null;
                }
            }
            return null;
        }

        const newMaterial: Material = {
            id: `material-${Date.now()}`,
            name,
            price: price || 0,
            lastUpdated: new Date().toISOString(),
            category,
            isManualPrice: true,
            link,
            boardSpec,
            sortOrder: Date.now(),
        };
        try {
            await addMaterial(newMaterial);
            setMaterials(prev => [...prev, newMaterial]);
            return newMaterial;
        } catch (error) {
            console.error('Failed to add material:', error);
            alert('Не удалось добавить материал.');
            return null;
        }
    }, [markDraftEstimatesWithPriceChange, materialsRef, setMaterials]);

    const handleForceAddMaterial = useCallback(async (material: Material) => {
        try {
            await addMaterial(material);
            setMaterials(prev => [...prev, material]);
        } catch (error) {
            console.error('Failed to force add material:', error);
        }
    }, [setMaterials]);

    const handleEditMaterialPrice = useCallback(async (materialId: string, newPrice: number) => {
        const material = materials.find(m => m.id === materialId);
        if (!material) return;

        const updatedMaterial = {
            ...material,
            price: newPrice,
            isManualPrice: true,
            lastUpdated: new Date().toISOString(),
        };
        try {
            await updateMaterial(updatedMaterial);
            setMaterials(prev => prev.map(m => m.id === materialId ? updatedMaterial : m));
            // Mark draft estimates for price refresh
            markDraftEstimatesWithPriceChange({ materialName: material.name });
        } catch (error) {
            console.error('Failed to update material price:', error);
            alert('Не удалось обновить цену материала.');
        }
    }, [materials, markDraftEstimatesWithPriceChange, setMaterials]);

    const handleEditMaterialLink = useCallback(async (materialId: string, link?: string) => {
        const material = materials.find(m => m.id === materialId);
        if (!material) return;

        const nextLink = link ? link.trim() : '';
        const updatedMaterial = { ...material, link: nextLink || undefined };
        try {
            await updateMaterial(updatedMaterial);
            setMaterials(prev => prev.map(m => m.id === materialId ? updatedMaterial : m));
        } catch (error) {
            console.error('Failed to update material link:', error);
            alert('Не удалось обновить ссылку материала.');
        }
    }, [materials, setMaterials]);

    const handleDeleteMaterial = useCallback(async (materialId: string) => {
        if (window.confirm('Вы уверены, что хотите удалить этот материал?')) {
            try {
                await deleteMaterial(materialId);
                setMaterials(prev => prev.filter(m => m.id !== materialId));
            } catch (error) {
                console.error('Failed to delete material:', error);
                alert('Не удалось удалить материал.');
            }
        }
    }, [setMaterials]);

    const handleAddWork = useCallback(async (name: string, category: SectionId, price: number): Promise<Work | null> => {
        const normalizedInput = normalizeKey(name);
        const existing = works.find(w => normalizeKey(w.name) === normalizedInput);

        if (existing) {
            const confirmed = window.confirm(
                `Работа «${existing.name}» уже существует (цена: ${existing.price} ₽).\n\nОбновить цену вместо создания дубликата?`
            );
            if (confirmed) {
                const updated = { ...existing, price };
                try {
                    await updateWork(updated);
                    setWorks(prev => prev.map(w => w.id === existing.id ? updated : w));
                    markDraftEstimatesWithPriceChange({ workName: existing.name });
                    return updated;
                } catch (error) {
                    console.error('Failed to update work:', error);
                    alert('Не удалось обновить работу.');
                    return null;
                }
            }
            return null;
        }

        const newWork: Work = {
            id: `work-${Date.now()}`,
            name,
            price,
            category,
            sortOrder: Date.now(),
        };
        try {
            await addWork(newWork);
            setWorks(prev => [...prev, newWork]);
            return newWork;
        } catch (error) {
            console.error('Failed to add work:', error);
            alert('Не удалось добавить работу.');
            return null;
        }
    }, [works, markDraftEstimatesWithPriceChange, setWorks]);

    const handleForceAddWork = useCallback(async (work: Work) => {
        try {
            await addWork(work);
            setWorks(prev => [...prev, work]);
        } catch (error) {
            console.error('Failed to force add work:', error);
        }
    }, [setWorks]);

    const handleUpdateWork = useCallback(async (work: Work) => {
        try {
            await updateWork(work);
            setWorks(prev => prev.map(w => w.id === work.id ? work : w));
            markDraftEstimatesWithPriceChange({ workName: work.name });
        } catch (error) {
            console.error('Failed to update work:', error);
            alert('Не удалось обновить работу.');
        }
    }, [markDraftEstimatesWithPriceChange, setWorks]);

    const handleDeleteWork = useCallback(async (workId: string) => {
        if (window.confirm('Вы уверены, что хотите удалить эту работу?')) {
            try {
                await deleteWork(workId);
                setWorks(prev => prev.filter(w => w.id !== workId));
            } catch (error) {
                console.error('Failed to delete work:', error);
                alert('Не удалось удалить работу.');
            }
        }
    }, [setWorks]);

    const findMaterialDuplicates = useCallback(async () => {
        return findDuplicates(await loadMaterials());
    }, []);

    const handleUpdateMaterial = useCallback(async (material: Material): Promise<Material | null> => {
        const existing = materials.find(candidate => candidate.id === material.id);
        if (!existing) return null;
        const updatedMaterial: Material = {
            ...material,
            lastUpdated: new Date().toISOString(),
        };
        try {
            await updateMaterial(updatedMaterial);
            setMaterials(prev => prev.map(candidate => candidate.id === updatedMaterial.id ? updatedMaterial : candidate));
            if (existing.price !== updatedMaterial.price || existing.name !== updatedMaterial.name) {
                markDraftEstimatesWithPriceChange({ materialName: existing.name });
            }
            return updatedMaterial;
        } catch (error) {
            console.error('Failed to update material:', error);
            alert('Не удалось обновить материал.');
            return null;
        }
    }, [materials, markDraftEstimatesWithPriceChange, setMaterials]);

    const findWorkDuplicates = useCallback(async () => {
        return findDuplicates(await loadWorks());
    }, []);

    const handleMergeCatalogDuplicates = useCallback(async (
        type: 'material' | 'work',
        decisions: CatalogDuplicateDecision[],
    ): Promise<number> => {
        try {
            if (type === 'material') {
                const currentMaterials = await loadMaterials();
                const plan = buildCatalogDuplicateDeletePlan(currentMaterials, decisions);
                if (plan.deleteIds.length === 0) return 0;
                await deleteMaterials(plan.deleteIds);
                const deleteSet = new Set(plan.deleteIds);
                setMaterials(currentMaterials.filter(material => !deleteSet.has(material.id)));
                return plan.deleteIds.length;
            } else {
                const currentWorks = await loadWorks();
                const plan = buildCatalogDuplicateDeletePlan(currentWorks, decisions);
                if (plan.deleteIds.length === 0) return 0;
                await deleteWorks(plan.deleteIds);
                const deleteSet = new Set(plan.deleteIds);
                setWorks(currentWorks.filter(work => !deleteSet.has(work.id)));
                return plan.deleteIds.length;
            }
        } catch (error) {
            console.error('Failed to merge duplicates:', error);
            throw error;
        }
    }, [setMaterials, setWorks]);

    const handleAddBundle = useCallback(async (bundle: WorkBundle) => {
        const nextBundle: WorkBundle = {
            ...bundle,
            sortOrder: bundle.sortOrder ?? Date.now(),
        };
        try {
            await addBundle(nextBundle);
            setBundles(prev => [...prev, nextBundle]);
        } catch (error) {
            console.error('Failed to add bundle:', error);
            alert('Не удалось добавить комплект.');
        }
    }, [setBundles]);

    const handleUpdateBundle = useCallback(async (bundle: WorkBundle) => {
        try {
            await updateBundle(bundle);
            setBundles(prev => prev.map(b => b.id === bundle.id ? bundle : b));
        } catch (error) {
            console.error('Failed to update bundle:', error);
            alert('Не удалось обновить комплект.');
        }
    }, [setBundles]);

    const handleDeleteBundle = useCallback(async (bundleId: string) => {
        if (window.confirm('Вы уверены, что хотите удалить этот комплект?')) {
            try {
                await deleteBundle(bundleId);
                setBundles(prev => prev.filter(b => b.id !== bundleId));
            } catch (error) {
                console.error('Failed to delete bundle:', error);
                alert('Не удалось удалить комплект.');
            }
        }
    }, [setBundles]);


    const estimateContextValue = useMemo(() => ({
        view,
        setView,
        estimates,
        allEstimates: estimates,
        setEstimates,
        templates,
        setTemplates,
        currentEstimate,
        setCurrentEstimate,
        aiGenerationRequest,
        validationResult: editorValidationResult,
        actions: {
            onCreateNew: handleCreateNew,
            onCreateFromDraft: handleCreateFromDraft,
            onEdit: handleEdit,
            onDelete: handleDeleteEstimate,
            onDeleteVersion: handleDeleteEstimateVersion,
            onDeleteVersionDuplicates: handleDeleteVersionDuplicates,
            onSetArchived: handleSetArchived,
            onGeneratePdf: handleGeneratePdf,
            onRequestSave: handleSaveRequest,
            onDraftChange: handleDraftChange,
            onDirtyChange: handleDirtyChange,
            onSaveAsTemplate: handleSaveAsTemplate,
            onDeleteTemplate: handleDeleteTemplate,
            onBack: handleBackToHistory,
            onManageSections: () => handleNavigationAttempt(View.SECTIONS),
            onRequestAiGeneration: requestAiGeneration,
        },
    }), [
        view,
        estimates,
        templates,
        setEstimates,
        setTemplates,
        currentEstimate,
        setView,
        setCurrentEstimate,
        aiGenerationRequest,
        editorValidationResult,
        handleCreateNew,
        handleCreateFromDraft,
        handleEdit,
        handleDeleteEstimate,
        handleDeleteEstimateVersion,
        handleDeleteVersionDuplicates,
        handleSetArchived,
        handleGeneratePdf,
        handleSaveRequest,
        handleDraftChange,
        handleDirtyChange,
        handleSaveAsTemplate,
        handleDeleteTemplate,
        handleBackToHistory,
        handleNavigationAttempt,
        requestAiGeneration,
    ]);

    const catalogContextValue = useMemo(() => ({
        materials,
        materialsTotalCount: materials.length,
        works,
        worksTotalCount: works.length,
        bundles,
        bundlesTotalCount: bundles.length,
        onAddMaterial: handleAddMaterial,
        onForceAddMaterial: handleForceAddMaterial,
        onUpdateMaterial: handleUpdateMaterial,
        onEditMaterialPrice: handleEditMaterialPrice,
        onEditMaterialLink: handleEditMaterialLink,
        onDeleteMaterial: handleDeleteMaterial,
        onAddWork: handleAddWork,
        onForceAddWork: handleForceAddWork,
        onUpdateWork: handleUpdateWork,
        onDeleteWork: handleDeleteWork,
        onAddBundle: handleAddBundle,
        onUpdateBundle: handleUpdateBundle,
        onDeleteBundle: handleDeleteBundle,
        findMaterialDuplicates,
        findWorkDuplicates,
        onMergeCatalogDuplicates: handleMergeCatalogDuplicates,
    }), [
        materials,
        works,
        bundles,
        handleAddMaterial,
        handleForceAddMaterial,
        handleUpdateMaterial,
        handleEditMaterialPrice,
        handleEditMaterialLink,
        handleDeleteMaterial,
        handleAddWork,
        handleForceAddWork,
        handleUpdateWork,
        handleDeleteWork,
        handleAddBundle,
        handleUpdateBundle,
        handleDeleteBundle,
        findMaterialDuplicates,
        findWorkDuplicates,
        handleMergeCatalogDuplicates,
    ]);

    const [sectionsSaving, setSectionsSaving] = useState(false);
    const sectionsOwnerRef = useRef(supabaseUser?.id);
    sectionsOwnerRef.current = supabaseUser?.id;
    const persistSectionsDocument = useCallback(async (next: EstimateSectionsDocument) => {
        setSectionsError(null);
        setSectionsSaving(true);
        try {
            await saveEstimateSections(next);
            // Перечитываем из кэша: во время сохранения синк мог смёржить удалённый
            // документ — стейт не должен откатиться к устаревшему next.
            let stored = next;
            try {
                stored = (await loadEstimateSections())[0];
            } catch {
                // Кэш недоступен после успешного сохранения — оставляем next;
                // это не сбой сохранения и не должно грозить «Не удалось сохранить».
            }
            if (sectionsOwnerRef.current === next.id) {
                setSectionsDocument(stored && stored.id === next.id
                    ? normalizeEstimateSectionsDocument(stored, next.id)
                    : next);
            }
        } catch (error) {
            console.error('Failed to save estimate sections:', error);
            const message = error instanceof Error ? error.message : 'Не удалось сохранить разделы.';
            if (sectionsOwnerRef.current === next.id) setSectionsError(message);
            throw error;
        } finally {
            setSectionsSaving(false);
        }
    }, []);

    const sectionsContextValue = useMemo(() => ({
        document: sectionsDocument,
        activeLabels: getActiveEstimateLabels(sectionsDocument),
        saving: sectionsSaving,
        addLabel: async (name: string) => persistSectionsDocument(addEstimateLabel(sectionsDocument, name)),
        renameLabel: async (id: string, name: string) => persistSectionsDocument(renameEstimateLabel(sectionsDocument, id, name)),
        deleteLabel: async (id: string) => persistSectionsDocument(deleteEstimateLabel(sectionsDocument, id)),
        activeSections: getResolvedEstimateSections(sectionsDocument),
        allSections: getResolvedEstimateSections(sectionsDocument, { includeArchived: true }),
        isLoading: sectionsLoading,
        pending: offlineSync.pendingChanges.some(change => change.table === 'estimate_sections'),
        error: sectionsError,
        addSection: async (label: string) => persistSectionsDocument(addUserEstimateSection(sectionsDocument, label)),
        renameSection: async (id: CustomSectionId, label: string) => persistSectionsDocument(renameUserEstimateSection(sectionsDocument, id, label)),
        setArchived: async (id: CustomSectionId, archived: boolean) => persistSectionsDocument(setUserEstimateSectionArchived(sectionsDocument, id, archived)),
        reorderSections: async (order: SectionId[]) => persistSectionsDocument(reorderEstimateSections(sectionsDocument, order)),
        resolveConflict: async (choice: 'local' | 'remote') => persistSectionsDocument(resolveEstimateSectionsConflict(sectionsDocument, choice)),
    }), [offlineSync.pendingChanges, persistSectionsDocument, sectionsDocument, sectionsError, sectionsLoading, sectionsSaving]);

    const subscriptionContextValue = useMemo(() => ({
        subscription,
        subscriptionLoading,
        aiAccess,
    }), [subscription, subscriptionLoading, aiAccess]);

    const syncContextValue = useMemo(() => ({
        sync,
        setSync,
        isSaving,
        lastSaved,
        saveError,
        showToast,
    }), [sync, setSync, isSaving, lastSaved, saveError, showToast]);

    const passwordRecoveryModal = showPasswordRecoveryModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
            <div className="w-full max-w-md rounded-lg bg-surface p-6 shadow-2xl">
                <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold text-text-primary">Новый пароль</h2>
                    <button
                        type="button"
                        onClick={() => setShowPasswordRecoveryModal(false)}
                        className="text-text-secondary hover:text-text-primary"
                    >
                        ×
                    </button>
                </div>
                <div className="mt-4">
                    <label className="block text-sm text-text-secondary">Новый пароль</label>
                    <input
                        type="password"
                        value={recoveryPassword}
                        onChange={(e) => setRecoveryPassword(e.target.value)}
                        className="mt-1 w-full rounded-md bg-background border border-border px-3 py-2 text-text-primary"
                        autoComplete="new-password"
                    />
                </div>
                <div className="mt-6 flex gap-2">
                    <button
                        type="button"
                        onClick={handleUpdatePassword}
                        disabled={recoverySubmitting}
                        className="flex-1 rounded-md bg-primary px-4 py-2 text-text-primary font-medium disabled:opacity-60 hover:bg-primary-hover"
                    >
                        {recoverySubmitting ? 'Сохраняю…' : 'Сохранить'}
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowPasswordRecoveryModal(false)}
                        className="flex-1 rounded-md border border-border bg-background px-4 py-2 text-text-primary font-medium hover:bg-surface"
                    >
                        Отмена
                    </button>
                </div>
            </div>
        </div>
    ) : null;

    if (!isAuthenticated) {
        const entryActions = {
            offlineAvailable: offlineEntry.available,
            account: entryUser,
            lastPreparedAt: offlineEntry.lastPreparedAt,
            hint: [offlineEntry.hint, accessMessage].filter(Boolean).join(' '),
            onOfflineMode: handleEnterOfflineMode,
        };
        return (
            <ErrorBoundary>
            <div className="min-h-screen bg-background text-text-primary">
                <div inert={showLoginModal}>
                    <LandingPage>
                        <EntryActions {...entryActions} onOpenLogin={useSupabaseAuth ? () => setShowLoginModal(true) : undefined} />
                    </LandingPage>
                </div>
                {showLoginModal && (
                    <div className="fixed inset-0 z-50 flex flex-col items-center overflow-y-auto bg-black/60 px-5 py-6" role="dialog" aria-label="Вход" aria-modal="true">
                        <div className="relative my-auto w-full max-w-md">
                            <button
                                type="button"
                                onClick={() => setShowLoginModal(false)}
                                aria-label="Закрыть окно входа"
                                className="absolute -top-4 -right-4 bg-surface rounded-full w-8 h-8 flex items-center justify-center text-text-secondary hover:text-text-primary border border-border"
                            >
                                ×
                            </button>
                            <Login
                                onGoogleLogin={handleGoogleLogin}
                                onEmailLogin={handleEmailLogin}
                                onEmailSignup={handleEmailSignup}
                                onResetPassword={handleResetPassword}
                                useSupabaseAuth={useSupabaseAuth}
                            >
                                <EntryActions {...entryActions} />
                            </Login>
                        </div>
                    </div>
                )}
                {passwordRecoveryModal}
            </div>
            </ErrorBoundary>
        );
    }

    const pendingSyncError = offlineSync.pendingChanges.find(change => Boolean(change.lastError));
    const syncErrorMessage = sectionsDocument.syncConflict
        ? 'Конфликт разделов: откройте «Разделы смет» и выберите вариант.'
        : formatOfflineSyncError(pendingSyncError);

    return (
        <ErrorBoundary>
        <SubscriptionProvider value={subscriptionContextValue}>
            <EstimateSectionsProvider value={sectionsContextValue}>
            <CatalogProvider value={catalogContextValue}>
                <EstimateProvider value={estimateContextValue}>
                    <SyncProvider value={syncContextValue}>
                        <div className="min-h-screen bg-background text-text-primary">
            <Header
                currentView={view}
                onViewChange={handleNavigationAttempt}
                onOpenCommandPalette={() => setShowCommandPalette(true)}
                userName={displayName}
                onLogout={handleLogout}
                onUserNameClick={handleOpenPasswordChange}
                onProfileClick={() => setIsProfileModalOpen(true)}
                isElectron={!!window.electronAPI?.isElectron}
                mobileStatus={useSupabaseAuth && (
                    <StatusIndicators
                        compact
                        isOnline={offlineSync.isOnline}
                        isAppShellReady={offlineSync.isAppShellReady}
                        isSupabaseConnected={offlineSync.isSupabaseConnected}
                        isGoogleAuthOk={offlineSync.isGoogleAuthOk}
                        pendingCount={offlineSync.pendingChanges.length}
                        syncStatus={offlineSync.syncStatus}
                        workspaceStatus={offlineSync.workspaceStatus}
                        missingTableCount={offlineSync.missingTables.length}
                        lastPreparedAt={offlineSync.lastPreparedAt}
                        syncError={syncErrorMessage}
                        onSync={offlineSync.syncNow}
                        onPendingChangesClick={() => setIsOfflineChangesOpen(true)}
                    />
                )}
            />
            {offlineModeRaw && (
                <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-center text-sm text-amber-300">
                    {useSupabaseAuth
                        ? 'Офлайн-режим. Изменения сохраняются на устройстве и будут отправлены после восстановления связи.'
                        : accessMessage}
                </div>
            )}
            {appUpdateInfo && (
                <UpdateBanner
                    version={appUpdateInfo.version}
                    downloaded={appUpdateDownloaded}
                    downloading={appUpdateDownloading}
                    progress={appUpdateProgress}
                    onDownload={() => {
                        setAppUpdateDownloading(true);
                        window.electronAPI?.downloadUpdate?.();
                    }}
                    onInstall={() => window.electronAPI?.installUpdate?.()}
                    onDismiss={() => {
                        // Закрытие баннера не отменяет идущую загрузку: downloading
                        // сбрасывают только обработчики downloaded/error/notAvailable.
                        setAppUpdateInfo(null);
                    }}
                />
            )}
            {useSupabaseAuth && <div className="fixed bottom-4 left-4 z-50 hidden lg:block">
                <StatusIndicators
                    isOnline={offlineSync.isOnline}
                    isAppShellReady={offlineSync.isAppShellReady}
                    isSupabaseConnected={offlineSync.isSupabaseConnected}
                    isGoogleAuthOk={offlineSync.isGoogleAuthOk}
                    pendingCount={offlineSync.pendingChanges.length}
                    syncStatus={offlineSync.syncStatus}
                    workspaceStatus={offlineSync.workspaceStatus}
                    missingTableCount={offlineSync.missingTables.length}
                    lastPreparedAt={offlineSync.lastPreparedAt}
                    syncError={syncErrorMessage}
                    onSync={offlineSync.syncNow}
                    onPendingChangesClick={() => setIsOfflineChangesOpen(true)}
                />
            </div>}
            <main className="p-2 sm:p-4 md:p-6 max-w-8xl mx-auto pb-24 lg:pb-6">
                {isLoading ? (
                    <AppLoadingSkeleton />
                ) : (
                    <Suspense fallback={<AppLoadingSkeleton />}>
                        {view === View.HISTORY && (
                            <EstimateHistory />
                        )}
                        {view === View.EDITOR && (
                            <EstimateEditor key={editorSession} ref={editorRef} />
                        )}
                        {view === View.PRICES && (
                            <Prices />
                        )}
                        {view === View.WORKS && (
                            <Works />
                        )}
                        {view === View.BUNDLES && (
                            <Bundles />
                        )}
                        {view === View.HOUSE_CALCULATOR && (
                            <HouseCalculator
                                estimates={estimates}
                                materials={materials}
                                works={works}
                                historyLoaded={loadedFlags.estimates}
                                onRefreshEstimates={refreshHouseEstimates}
                                onCreateEstimate={handleCreateFromDraft}
                            />
                        )}
                        {view === View.ANALYTICS && (
                            <Analytics
                                estimates={estimates}
                                isLoading={isLoading}
                                onUpdateSqmFields={handleUpdateSqmFields}
                                onOpenEstimate={handleEditPendingEstimate}
                            />
                        )}
                        {view === View.CUTTING && (
                            <Cutting key={supabaseUser?.id ?? 'no-user'} userId={supabaseUser?.id ?? ''} />
                        )}
                        {view === View.WIKI && (
                            <Suspense fallback={<WikiSkeleton />}>
                                <Wiki />
                            </Suspense>
                        )}
                        {view === View.SECTIONS && (
                            <EstimateSectionsSettings />
                        )}
                    </Suspense>
                )}
            </main>
            {saveDialog?.kind === 'options' && (
                <div
                    className="fixed inset-0 bg-black/40 flex items-center justify-center z-50"
                    role="dialog"
                    aria-modal="true"
                    onKeyDown={handleSaveDialogKeyDown}
                >
                    <FocusLock returnFocus>
                        <div className="bg-surface p-6 rounded-xl shadow-2xl w-full max-w-md">
                            <h3 className="text-xl font-semibold mb-5">Сохранить изменения</h3>
                            {editorDraft?.isArchived && (
                                <label className="mb-4 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 text-sm text-amber-100">
                                    <input type="checkbox" checked={restoreArchivedOnSave} onChange={event => setRestoreArchivedOnSave(event.target.checked)} className="h-4 w-4 accent-primary" />
                                    После сохранения вернуть смету в текущие
                                </label>
                            )}
                            <div className="flex flex-col gap-3">
                                {isEditorDraftLatestVersion && (
                                    <button
                                        disabled={savingDraft}
                                        onClick={() => void handleConfirmSave('overwrite')}
                                        className="w-full bg-primary text-white py-2 rounded-md font-semibold"
                                    >
                                        {editorDraft?.isArchived && restoreArchivedOnSave ? 'Сохранить и вернуть в текущие' : `Сохранить изменения в v${editorDraft?.version ?? 1}`}
                                    </button>
                                )}
                                <button
                                    disabled={savingDraft}
                                    onClick={() => void handleConfirmSave('new')}
                                    className="w-full bg-gradient-to-r from-indigo-600 to-purple-600 text-white py-2 rounded-md font-semibold"
                                >
                                    {editorDraft?.isArchived && restoreArchivedOnSave
                                        ? 'Создать новую версию и вернуть'
                                        : isEditorDraftLatestVersion ? 'Создать новую версию' : `Создать новую версию на основе v${editorDraft?.version ?? 1}`}
                                </button>
                                <button
                                    disabled={savingDraft}
                                    onClick={closeSaveDialogs}
                                    className="w-full border border-border rounded-md py-2 font-semibold"
                                >
                                    Отменить
                                </button>
                            </div>
                        </div>
                    </FocusLock>
                </div>
            )}
            {saveDialog?.kind === 'unsaved' && (
                <div
                    className="fixed inset-0 bg-black/30 flex items-center justify-center z-40"
                    role="dialog"
                    aria-modal="true"
                    onKeyDown={handleSaveDialogKeyDown}
                >
                    <FocusLock returnFocus>
                        <div className="bg-surface p-6 rounded-xl shadow-2xl w-full max-w-sm">
                            <h3 className="text-lg font-semibold mb-2">Несохранённые изменения</h3>
                            <p className="text-sm text-text-secondary mb-4">Сохранить правки в текущей смете перед переходом?</p>
                            <div className="flex flex-col gap-3">
                                <button
                                    onClick={() => requestSave(saveDialog.destination)}
                                    className="w-full bg-primary text-white py-2 rounded-md font-semibold"
                                >
                                    Сохранить изменения и продолжить
                                </button>
                                <button
                                    onClick={handleUnsavedDiscard}
                                    className="w-full bg-red-600 text-white py-2 rounded-md font-semibold"
                                >
                                    Не сохранять и продолжить
                                </button>
                                <button
                                    onClick={closeSaveDialogs}
                                    className="w-full border border-border rounded-md py-2 font-semibold"
                                >
                                    Отмена
                                </button>
                            </div>
                        </div>
                    </FocusLock>
                </div>
            )}
            {showPdfStyleModal && (
                <PdfStyleModal
                    estimate={pendingExportEstimate}
                    onClose={() => {
                        setShowPdfStyleModal(false);
                        setPendingExportEstimate(null);
                    }}
                    onSelectStyle={handlePdfStyleSelect}
                />
            )}
            {showContractNameModal && pendingExportEstimate && (
                <ContractNameModal
                    onClose={() => {
                        setShowContractNameModal(false);
                        setPendingExportEstimate(null);
                    }}
                    onConfirm={handleContractNameConfirm}
                    defaultContractName={`Приложение № 1 к договору КМ ${pendingExportEstimate.estimateNumber}`}
                />
            )}
            <ProfileModal
                isOpen={isProfileModalOpen}
                onClose={() => setIsProfileModalOpen(false)}
                user={supabaseUser}
                estimates={estimates}
                materials={materials}
                works={works}
                bundles={bundles}
                updateAvailableVersion={appUpdateInfo?.version ?? null}
                updateDownloadedVersion={appUpdateDownloaded ? appUpdateInfo?.version ?? null : null}
                updateProgress={appUpdateProgress}
                downloading={appUpdateDownloading}
            />
            <OfflineChangesModal
                isOpen={isOfflineChangesOpen}
                isOnline={offlineSync.isOnline}
                changes={offlineSync.pendingChanges}
                onClose={() => setIsOfflineChangesOpen(false)}
                onSync={offlineSync.syncNow}
                onEditEstimate={handleEditPendingEstimate}
                onOpenTable={handleOpenPendingTable}
            />
            {passwordRecoveryModal}
            {showCommandPalette && (
                <Suspense fallback={null}>
                    <CommandPalette
                        open
                        onClose={() => setShowCommandPalette(false)}
                        commands={paletteCommands}
                    />
                </Suspense>
            )}
            <SyncToast
                visible={sync.visible}
                message={sync.message}
                type={sync.type}
                onClose={() => setSync(s => ({ ...s, visible: false }))}
                saveStatus={isSaving ? 'saving' : saveError ? 'error' : lastSaved ? 'saved' : 'idle'}
                lastSaved={lastSaved}
                saveError={saveError}
            />
            <ScrollToTop />
                        </div>
                    </SyncProvider>
                </EstimateProvider>
            </CatalogProvider>
            </EstimateSectionsProvider>
        </SubscriptionProvider>
        </ErrorBoundary>
    );
};

export default App;
