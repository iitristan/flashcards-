import { create } from 'zustand';
import { 
  Deck, 
  Flashcard, 
  StudyMode, 
  ReviewRating, 
  ThemeType, 
  UserPreferences, 
  StudySessionState, 
  StudyLogEntry,
  CardReviewResult,
  DeckPlaylist, 
  CardSortOption, 
  CardFilterOption, 
  SparkleStyle,
  CardGroupFilterConfig,
  CardGroupFilterItem,
  DEFAULT_CARD_GROUP_FILTERS,
  NMAT_DEFAULT_CARD_GROUP_FILTERS,
} from '@/types';
import { deckService } from '@/lib/services/deckService';
import { soundEffects } from '@/lib/soundEffects';
import { shuffleArray, computeDeckStats } from '@/lib/services/flashcardService';
import { syncService } from '@/lib/services/syncService';
import { getSupabaseClient } from '@/lib/supabase/client';
import {
  resolveCardSubject,
  resolveNmatCardSubject,
  getSubjectCards,
  getSubjectMissedCards,
  getNmatSubjectCards,
  getNmatSubjectMissedCards,
} from '@/lib/services/boardReadinessService';
import { NDLESubject, NDLE_SUBJECT_CONFIGS } from '@/types/ndle';
import {
  NMATSubject,
  NMAT_SUBJECT_CONFIGS,
  isNmatSubjectName,
  isNmatDeck,
} from '@/types/nmat';

const PREFS_STORAGE_KEY = 'nutrianki_prefs_v1';
const ACTIVE_SESSION_STORAGE_KEY = 'nutrianki_active_session_v1';
export const CARD_GROUP_FILTERS_STORAGE_KEY = 'nutriboard_card_group_filters_v1';
export const NMAT_GROUP_FILTERS_STORAGE_KEY = 'nutriboard_nmat_group_filters_v1';
export const EXAM_TRACK_STORAGE_KEY = 'nutriboard_exam_track_v1';
export const RND_BANNER_STORAGE_KEY = 'nutriboard_rnd_banner_dismissed_v1';

let localSessionSaveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSessionLocalStorageSave(
  session: StudySessionState,
  sessionDeckId: string,
  targetDeckId: string | undefined,
  isPracticeArea: boolean,
  practiceCode: string | null | undefined
) {
  if (typeof window === 'undefined') return;
  if (localSessionSaveTimer) clearTimeout(localSessionSaveTimer);
  localSessionSaveTimer = setTimeout(() => {
    localSessionSaveTimer = null;
    try {
      const serialized = JSON.stringify(session);
      localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, serialized);
      if (sessionDeckId) localStorage.setItem(`nutrianki_deck_session_${sessionDeckId}`, serialized);
      if (!isPracticeArea && targetDeckId && targetDeckId !== sessionDeckId) {
        localStorage.setItem(`nutrianki_deck_session_${targetDeckId}`, serialized);
      }
      if (practiceCode) localStorage.setItem(`nutriboard_practice_session_${practiceCode}`, serialized);
    } catch {}
  }, 450);
}

function getSubjectCodeForArea(subject?: NDLESubject | NMATSubject): string | null {
  if (!subject) return null;
  if (isNmatSubjectName(subject)) {
    return NMAT_SUBJECT_CONFIGS[subject]?.code || null;
  }
  return NDLE_SUBJECT_CONFIGS[subject as NDLESubject]?.code || null;
}

function getNmatGroupKeyFromCode(code: string): string {
  switch (code) {
    case 'VERB': return 'verb';
    case 'INDUC': return 'induc';
    case 'QUANT': return 'quant';
    case 'PERC': return 'perc';
    case 'BIO': return 'bio';
    case 'PHYS': return 'phys';
    case 'SOCSCI': return 'socsci';
    case 'CHEM': return 'chem';
    default: return 'verb';
  }
}

function getInitialExamTrack(): import('@/types').ExamTrack {
  if (typeof window === 'undefined') return 'NDLE';
  try {
    const saved = localStorage.getItem(EXAM_TRACK_STORAGE_KEY);
    if (saved === 'NMAT' || saved === 'NDLE') return saved;
  } catch {}
  return 'NDLE';
}

function getInitialRndBannerDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(RND_BANNER_STORAGE_KEY) === 'true';
  } catch {}
  return false;
}

function getInitialCardGroupFilters(): Record<string, CardGroupFilterConfig> {
  if (typeof window === 'undefined') return DEFAULT_CARD_GROUP_FILTERS;
  try {
    const raw = localStorage.getItem(CARD_GROUP_FILTERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        return parsed;
      }
    }
  } catch {}
  return DEFAULT_CARD_GROUP_FILTERS;
}

const DEFAULT_PREFS: UserPreferences = {
  theme: 'matcha',
  examTrack: 'NDLE',
  timerDuration: 0, // 0 = off, 10, 15, 20, 25, 30
  soundEnabled: true,
  autoFlip: false,
  dailyGoal: 15,
  studyStreak: 1,
  lastStudyDate: null
};

// Module-level flags to prevent duplicate channel creation or duplicate auth listeners on re-mount
let isAuthListenerAttached = false;
let isRealtimeSubscribed = false;

// Optimization: Debounce & dedup syncWithCloud to prevent rapid successive full-pulls
let syncDebounceGlobal: ReturnType<typeof setTimeout> | null = null;
let lastCloudSyncTimestamp: string | undefined = undefined;
let isSyncInProgress = false;

const SYNC_TIMESTAMP_STORAGE_KEY = 'nutriboard_last_cloud_sync_ts';

function getStoredSyncTimestamp(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return localStorage.getItem(SYNC_TIMESTAMP_STORAGE_KEY) || undefined;
  } catch {
    return undefined;
  }
}

function setStoredSyncTimestamp(ts?: string | null) {
  if (typeof window === 'undefined' || !ts) return;
  lastCloudSyncTimestamp = ts;
  try {
    localStorage.setItem(SYNC_TIMESTAMP_STORAGE_KEY, ts);
  } catch {}
}

// Optimization: Self-echo guard — suppress realtime-triggered re-pulls while we're actively pushing
let isSelfPushing = false;
let selfPushCooldownTimer: ReturnType<typeof setTimeout> | null = null;
let checkpointDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function markSelfPushStart() {
  isSelfPushing = true;
  if (selfPushCooldownTimer) clearTimeout(selfPushCooldownTimer);
}

function markSelfPushEnd() {
  // Keep guard up for 3 seconds after push completes to allow realtime echo to pass
  if (selfPushCooldownTimer) clearTimeout(selfPushCooldownTimer);
  selfPushCooldownTimer = setTimeout(() => {
    isSelfPushing = false;
  }, 3000);
}

// Tombstone tracking: Prevents sync from resurrecting decks deleted locally
const TOMBSTONE_STORAGE_KEY = 'nutrianki_deleted_deck_tombstones_v1';

export function getDeletedDeckTombstones(): Set<string> {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(TOMBSTONE_STORAGE_KEY) : null;
    if (raw) return new Set(JSON.parse(raw));
  } catch {}
  return new Set();
}

export function addDeletedDeckTombstone(id: string) {
  try {
    if (typeof window === 'undefined') return;
    const set = getDeletedDeckTombstones();
    set.add(id);
    const arr = Array.from(set).slice(-500);
    localStorage.setItem(TOMBSTONE_STORAGE_KEY, JSON.stringify(arr));
  } catch {}
}

export function removeDeletedDeckTombstone(id: string) {
  try {
    if (typeof window === 'undefined') return;
    const set = getDeletedDeckTombstones();
    if (set.has(id)) {
      set.delete(id);
      localStorage.setItem(TOMBSTONE_STORAGE_KEY, JSON.stringify(Array.from(set)));
    }
  } catch {}
}

export function isDeckTombstoned(id: string): boolean {
  return getDeletedDeckTombstones().has(id);
}


interface NutriStore {
  // State
  decks: Deck[];
  playlists: DeckPlaylist[];
  isLoadingDecks: boolean;
  activeDeckId: string | null;
  activeSession: StudySessionState | null;
  preferences: UserPreferences;
  saveStatus: 'idle' | 'saving' | 'saved' | 'error' | 'syncing';
  resumeAvailableSession: StudySessionState | null;

  // Exam Track & Registration Milestone
  currentTrack: import('@/types').ExamTrack;
  setExamTrack: (track: import('@/types').ExamTrack) => void;
  dismissRndBanner: boolean;
  setDismissRndBanner: (dismiss: boolean) => void;

  // Cloud Sync & Auth State
  user: { id: string; email?: string } | null;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error' | 'offline';
  lastSyncedAt: string | null;
  isAuthModalOpen: boolean;
  setIsAuthModalOpen: (open: boolean) => void;
  initAuth: () => Promise<void>;
  syncWithCloud: () => Promise<void>;
  resetLocalAndPullFromCloud: () => Promise<void>;

  // Session & Progress Actions
  setResumeAvailableSession: (session: StudySessionState | null) => void;
  resumeSession: (deckId?: string) => void;
  dismissResumeSession: (deckId?: string) => void;
  deckCheckpoints: Record<string, StudySessionState>;
  getDeckCheckpoint: (deckId: string) => StudySessionState | null;
  clearDeckCheckpoint: (deckId: string) => void;

  // Deck Actions
  loadDecks: () => Promise<void>;
  setActiveDeckId: (id: string | null) => void;
  createDeck: (deck: Parameters<typeof deckService.createDeck>[0], cards?: Parameters<typeof deckService.createDeck>[1]) => Promise<Deck>;
  updateDeck: (id: string, updates: Parameters<typeof deckService.updateDeck>[1]) => Promise<void>;
  deleteDeck: (id: string) => Promise<void>;
  resetDecks: () => Promise<void>;
  importMultipleDecks: (decks: Deck[]) => Promise<void>;
  importQuizletFoodServiceDeck: () => Promise<Deck>;

  // Playlist Actions
  loadPlaylists: () => Promise<void>;
  createPlaylist: (playlist: Parameters<typeof deckService.createPlaylist>[0]) => Promise<DeckPlaylist>;
  updatePlaylist: (id: string, updates: Parameters<typeof deckService.updatePlaylist>[1]) => Promise<void>;
  deletePlaylist: (id: string) => Promise<void>;
  startPlaylistSession: (playlistId: string, mode: StudyMode, shuffle?: boolean) => Promise<void>;

  // Card Actions
  addCard: (deckId: string, card: Parameters<typeof deckService.addCard>[1]) => Promise<void>;
  updateCard: (deckId: string, cardId: string, updates: Parameters<typeof deckService.updateCard>[2]) => Promise<void>;
  deleteCard: (deckId: string, cardId: string) => Promise<void>;
  saveCardNote: (deckId: string, cardId: string, note: string) => Promise<void>;

  // Session Actions
  startStudySession: (
    deckId: string,
    mode: StudyMode,
    filterDueOnly?: boolean,
    options?: {
      sort?: CardSortOption;
      filter?: CardFilterOption;
      searchQuery?: string;
      resume?: boolean;
      startFresh?: boolean;
    }
  ) => Promise<void>;
  startPracticeAreaSession: (
    subject: NDLESubject | NMATSubject,
    options?: {
      mode?: StudyMode;
      searchQuery?: string;
      sort?: CardSortOption;
      filter?: CardFilterOption;
      sparkleStyle?: SparkleStyle;
      resume?: boolean;
      startFresh?: boolean;
      missedOnly?: boolean;
      limit?: number;
    }
  ) => Promise<void>;
  updateSessionFilterAndSort: (options: {
    sort?: CardSortOption;
    filter?: CardFilterOption;
    searchQuery?: string;
    sparkleStyle?: SparkleStyle;
  }) => void;
  recordAnswer: (options: {
    rating?: ReviewRating;
    userAnswer?: string;
    isCorrect: boolean;
    verdict?: 'correct' | 'partially_correct' | 'incorrect';
    feedback?: string;
    timeSpentSeconds?: number;
  }) => Promise<void>;
  restartCurrentSession: (missedOnly?: boolean) => void;
  endStudySession: () => void;

  // Analytics Actions
  analytics: import('@/types').LearningAnalyticsData | null;
  loadAnalytics: () => Promise<void>;

  // Preferences Actions
  setTheme: (theme: ThemeType) => void;
  updatePreferences: (updates: Partial<UserPreferences>) => void;
  initPreferences: () => void;

  // Card Group Filter Management (strictly separated by exam track)
  cardGroupFilters: Record<string, CardGroupFilterConfig>;
  nmatGroupFilters: Record<string, CardGroupFilterConfig>;
  updateGroupFilterConfig: (groupId: string, updates: Partial<CardGroupFilterConfig>) => void;
  updatePracticeAreaName: (groupId: string, newName: string) => void;
  deletePracticeArea: (groupId: string) => Promise<void>;
  assignCardToPracticeArea: (deckId: string, cardId: string, practiceAreaId: string) => Promise<void>;
  unassignCardFromPracticeArea: (deckId: string, cardId: string) => Promise<void>;
  addGroupFilterItem: (groupId: string, item: { label: string; tag: string }) => void;
  removeGroupFilterItem: (groupId: string, filterId: string) => void;
  toggleGroupFilterItem: (groupId: string, filterId: string, enabled?: boolean) => void;
  reorderGroupFilterItems: (groupId: string, filterIds: string[]) => void;
  resetGroupFilterConfig: (groupId: string) => void;
  resetAllGroupFilters: () => void;
}

export const useNutriStore = create<NutriStore>((set, get) => ({
  decks: [],
  playlists: [],
  isLoadingDecks: true,
  activeDeckId: null,
  activeSession: null,
  preferences: DEFAULT_PREFS,
  saveStatus: 'idle',
  resumeAvailableSession: null,
  deckCheckpoints: {},
  cardGroupFilters: DEFAULT_CARD_GROUP_FILTERS,
  nmatGroupFilters: NMAT_DEFAULT_CARD_GROUP_FILTERS,

  // Exam Track & Registration Milestone (SSR deterministic defaults to prevent hydration mismatch)
  currentTrack: 'NDLE',
  setExamTrack: (track) => {
    const updatedPrefs: UserPreferences = { ...get().preferences, examTrack: track };
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(EXAM_TRACK_STORAGE_KEY, track);
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(updatedPrefs));
      }
    } catch {}
    set({ currentTrack: track, preferences: updatedPrefs });
    if (get().user) {
      syncService.pushPreferences(updatedPrefs).catch(() => {});
    }
  },
  dismissRndBanner: false,
  setDismissRndBanner: (dismiss) => {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(RND_BANNER_STORAGE_KEY, String(dismiss));
      }
    } catch {}
    set({ dismissRndBanner: dismiss });
  },

  user: null,
  syncStatus: 'idle',
  lastSyncedAt: null,
  isAuthModalOpen: false,
  setIsAuthModalOpen: (open) => set({ isAuthModalOpen: open }),

  setResumeAvailableSession: (session) => set({ resumeAvailableSession: session }),

  getDeckCheckpoint: (deckId: string) => {
    const { deckCheckpoints, activeSession, resumeAvailableSession } = get();
    if (deckCheckpoints[deckId]) {
      const cp = deckCheckpoints[deckId];
      if (!cp.isCompleted && (!cp.cardsQueue || cp.currentIndex < cp.cardsQueue.length)) {
        return cp;
      }
      return null;
    }
    if (activeSession?.deckId === deckId) {
      if (!activeSession.isCompleted && (!activeSession.cardsQueue || activeSession.currentIndex < activeSession.cardsQueue.length) && (activeSession.currentIndex > 0 || (activeSession.results || []).length > 0)) {
        return activeSession;
      }
    }
    if (resumeAvailableSession?.deckId === deckId) {
      if (!resumeAvailableSession.isCompleted && (!resumeAvailableSession.cardsQueue || resumeAvailableSession.currentIndex < resumeAvailableSession.cardsQueue.length) && (resumeAvailableSession.currentIndex > 0 || (resumeAvailableSession.results || []).length > 0)) {
        return resumeAvailableSession;
      }
    }
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(`nutrianki_deck_session_${deckId}`);
        if (stored) {
          const parsed: StudySessionState = JSON.parse(stored);
          const isFinished = parsed?.isCompleted || (parsed?.cardsQueue && parsed.currentIndex >= parsed.cardsQueue.length);
          if (isFinished) {
            localStorage.removeItem(`nutrianki_deck_session_${deckId}`);
          } else if (parsed && (parsed.currentIndex > 0 || (parsed.results || []).length > 0)) {
            return parsed;
          }
        }
        if (deckId.startsWith('practice-area-')) {
          const pCode = deckId.replace('practice-area-', '');
          const pStored = localStorage.getItem(`nutriboard_practice_session_${pCode}`);
          if (pStored) {
            const parsed: StudySessionState = JSON.parse(pStored);
            const isFinished = parsed?.isCompleted || (parsed?.cardsQueue && parsed.currentIndex >= parsed.cardsQueue.length);
            if (isFinished) {
              localStorage.removeItem(`nutriboard_practice_session_${pCode}`);
            } else if (parsed && (parsed.currentIndex > 0 || (parsed.results || []).length > 0)) {
              return parsed;
            }
          }
        }
      } catch {}
    }
    return null;
  },

  clearDeckCheckpoint: (deckId: string) => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(`nutrianki_deck_session_${deckId}`);
        if (deckId.startsWith('practice-area-')) {
          const pCode = deckId.replace('practice-area-', '');
          localStorage.removeItem(`nutriboard_practice_session_${pCode}`);
        }
        const active = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
        if (active) {
          const parsed = JSON.parse(active);
          if (parsed?.deckId === deckId) {
            localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
          }
        }
      } catch {}
    }
    set((state) => {
      const nextCheckpoints = { ...state.deckCheckpoints };
      delete nextCheckpoints[deckId];
      return {
        deckCheckpoints: nextCheckpoints,
        resumeAvailableSession: state.resumeAvailableSession?.deckId === deckId ? null : state.resumeAvailableSession,
        activeSession: state.activeSession?.deckId === deckId ? null : state.activeSession
      };
    });
  },

  resumeSession: (deckId?: string) => {
    const targetDeckId = deckId || get().resumeAvailableSession?.deckId;
    const session = targetDeckId ? get().getDeckCheckpoint(targetDeckId) : get().resumeAvailableSession;
    if (session) {
      set({
        activeSession: session,
        activeDeckId: session.deckId,
        resumeAvailableSession: null
      });
    }
  },

  dismissResumeSession: (deckId?: string) => {
    const targetDeckId = deckId || get().resumeAvailableSession?.deckId;
    if (targetDeckId) {
      get().clearDeckCheckpoint(targetDeckId);
    } else {
      set({ resumeAvailableSession: null });
      if (typeof window !== 'undefined') {
        localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
      }
    }
    const session = get().resumeAvailableSession;
    if (session?.id) {
      syncService.completeStudySession(session.id).catch(console.error);
    }
  },

  initAuth: async () => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      await get().syncWithCloud();
      return;
    }

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        set({
          user: { id: session.user.id, email: session.user.email },
        });
        await get().syncWithCloud();
      } else {
        // Zero-login shared cloud sync (Works out-of-the-box without requiring user signup/auth)
        const currentUser = await syncService.getCurrentUser();
        set({
          user: currentUser || { id: '00000000-0000-0000-0000-000000000001', email: 'shared@nutriboard.cloud' },
        });
        await get().syncWithCloud();
      }

      // Attach auth listener only once per browser session
      if (!isAuthListenerAttached) {
        isAuthListenerAttached = true;
        supabase.auth.onAuthStateChange(async (event, newSession) => {
          syncService.clearUserCache();
          if (newSession?.user) {
            set({
              user: { id: newSession.user.id, email: newSession.user.email },
            });
            if (event === 'SIGNED_IN') {
              await get().syncWithCloud();
            }
          } else {
            set({
              user: { id: '00000000-0000-0000-0000-000000000001', email: 'shared@nutriboard.cloud' },
            });
          }
        });
      }

      // Realtime cross-device sync: listen for changes made on other devices
      let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
      const triggerRealtimeSync = () => {
        // Self-echo guard: skip re-pull if WE just pushed data (our own change echo)
        if (isSelfPushing) {
          return;
        }
        if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
        syncDebounceTimer = setTimeout(() => {
          get().syncWithCloud();
        }, 2000); // Increased debounce to 2s to batch multiple rapid realtime events
      };

      // Subscribe to realtime changes only once per browser session
      if (!isRealtimeSubscribed) {
        try {
          const channels = supabase.getChannels();
          const existing = channels.find(
            (c) =>
              c.topic === 'realtime:nutriboard_live_sync' ||
              c.topic === 'realtime:nutrianki_live_sync'
          );

          if (existing) {
            // Already subscribed, do not re-add listeners to prevent Supabase Realtime error
            if (existing.state === 'joined' || existing.state === 'joining') {
              isRealtimeSubscribed = true;
              return;
            }
            supabase.removeChannel(existing);
          }

          supabase
            .channel('nutriboard_live_sync')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'decks' }, triggerRealtimeSync)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'playlists' }, triggerRealtimeSync)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'user_preferences' }, triggerRealtimeSync)
            .subscribe((status) => {
              if (status === 'SUBSCRIBED') {
                isRealtimeSubscribed = true;
              }
            });
          isRealtimeSubscribed = true;
        } catch (realtimeErr) {
          console.warn('Realtime subscription skipped:', realtimeErr);
        }
      }
    } catch (err) {
      console.error('Failed to init auth listener:', err);
    }
  },

  syncWithCloud: async () => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      set({ syncStatus: 'offline' });
      return;
    }

    // Dedup: if a sync is already in progress, debounce and skip
    if (isSyncInProgress) {
      if (syncDebounceGlobal) clearTimeout(syncDebounceGlobal);
      syncDebounceGlobal = setTimeout(() => {
        get().syncWithCloud();
      }, 3000);
      return;
    }

    const currentUser = await syncService.getCurrentUser();
    if (!currentUser) {
      set({ syncStatus: 'idle' });
      return;
    }

    isSyncInProgress = true;
    set({ syncStatus: 'syncing' });
    try {
      let effectiveSince = lastCloudSyncTimestamp || getStoredSyncTimestamp();
      if (!effectiveSince) {
        const currentLocal = get().decks.length > 0 ? get().decks : await deckService.getDecks();
        for (const d of currentLocal) {
          if (d.updatedAt && (!effectiveSince || d.updatedAt > effectiveSince)) effectiveSince = d.updatedAt;
          for (const c of d.cards || []) {
            const ts = c.updatedAt || c.lastReviewedAt;
            if (ts && (!effectiveSince || ts > effectiveSince)) effectiveSince = ts;
          }
        }
      }

      const cloudData = await syncService.pullFromCloud(effectiveSince);
      const localDecksCurrent = get().decks.length > 0 ? get().decks : await deckService.getDecks();
      const currentCardsCount = localDecksCurrent.reduce((s, d) => s + (d.cards?.length || 0), 0);
      const isMissingDecks = Boolean(
        cloudData && 
        ((cloudData.totalDecks && localDecksCurrent.length < cloudData.totalDecks) ||
         (cloudData.totalCards && currentCardsCount < cloudData.totalCards))
      );

      if (cloudData && cloudData.upToDate && !isMissingDecks) {
        if (cloudData.latestTimestamp) {
          setStoredSyncTimestamp(cloudData.latestTimestamp);
        }
        // Fast-path: Local database is already completely up to date! (< 200 bytes transferred)
        if (cloudData.preferences) {
          const mergedPrefs: UserPreferences = { ...get().preferences, ...cloudData.preferences };
          set({ preferences: mergedPrefs });
        }
        if (cloudData.activeSession) {
          set({ resumeAvailableSession: cloudData.activeSession });
        }
        // Conditionally pull only recent review logs
        try {
          const localLogs = await deckService.getReviewLogs();
          let latestTimestamp: string | undefined = undefined;
          if (localLogs && localLogs.length > 0) {
            for (const l of localLogs) {
              const ts = l.timestamp || l.createdAt;
              if (ts && (!latestTimestamp || ts > latestTimestamp)) latestTimestamp = ts;
            }
          }
          const remoteLogs = await syncService.pullStudyLogs(latestTimestamp);
          if (remoteLogs && remoteLogs.length > 0) {
            const logMap = new Map();
            for (const l of localLogs) logMap.set(l.id || `${l.cardId}_${l.timestamp || l.createdAt}`, l);
            for (const r of remoteLogs) {
              const key = r.id || `${r.cardId}_${r.createdAt || r.timestamp}`;
              if (!logMap.has(key)) logMap.set(key, r);
            }
            await deckService.saveReviewLogs(Array.from(logMap.values()));
            await get().loadAnalytics();
          }
        } catch {}

        set({
          syncStatus: 'synced',
          lastSyncedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        return;
      }

      // If client is missing decks (e.g. tablet only has 30 decks while cloud has 87),
      // perform full safe batched sync (< 2 MB per batch, 100% safe for Vercel limits)
      if (isMissingDecks) {
        console.log(`[Sync] Device has ${localDecksCurrent.length} decks, but cloud has ${cloudData?.totalDecks} decks. Performing full batched sync...`);
        const { decks: batchedDecks } = await syncService.pullAllDecksInBatches();
        await deckService.setAllDecks(batchedDecks);
        if (cloudData?.latestTimestamp) {
          setStoredSyncTimestamp(cloudData.latestTimestamp);
        }
        set({
          decks: batchedDecks,
          syncStatus: 'synced',
          lastSyncedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        return;
      }

      // Fast-path: Incremental Delta Merge (< 5 KB transferred, 99.9% egress reduction)
      if (cloudData && cloudData.isDelta && cloudData.decks) {
        if (cloudData.latestTimestamp) {
          setStoredSyncTimestamp(cloudData.latestTimestamp);
        }
        const localDecks = await deckService.getDecks();
        const incomingCardsByDeck = new Map<string, Flashcard[]>();
        for (const d of cloudData.decks) {
          if (d.cards && d.cards.length > 0) {
            incomingCardsByDeck.set(d.id, d.cards);
          }
        }

        const localDeckMap = new Map(localDecks.map((d) => [d.id, d]));
        for (const incDeck of cloudData.decks) {
          if (isDeckTombstoned(incDeck.id)) {
            continue;
          }
          const existing = localDeckMap.get(incDeck.id);
          if (existing) {
            existing.title = incDeck.title;
            existing.description = incDeck.description;
            existing.category = incDeck.category;
            existing.color = incDeck.color;
            existing.icon = incDeck.icon;
            existing.tags = incDeck.tags;
            existing.updatedAt = incDeck.updatedAt;
          } else {
            localDecks.push(incDeck);
            localDeckMap.set(incDeck.id, incDeck);
          }
        }

        for (const [deckId, incomingCards] of incomingCardsByDeck.entries()) {
          const deck = localDeckMap.get(deckId);
          if (deck) {
            const cardMap = new Map((deck.cards || []).map((c) => [c.id, c]));
            for (const incCard of incomingCards) {
              cardMap.set(incCard.id, incCard);
            }
            deck.cards = Array.from(cardMap.values());
            deck.stats = computeDeckStats(deck.cards);
          }
        }

        await deckService.setAllDecks(localDecks);
        if (cloudData.preferences) {
          set({ preferences: { ...get().preferences, ...cloudData.preferences } });
        }
        if (cloudData.activeSession) {
          set({ resumeAvailableSession: cloudData.activeSession });
        }

        set({
          decks: [...localDecks],
          syncStatus: 'synced',
          lastSyncedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        return;
      }

      if (cloudData && cloudData.latestTimestamp) {
        setStoredSyncTimestamp(cloudData.latestTimestamp);
      }
      if (cloudData && cloudData.decks) {
        const localDecks = await deckService.getDecks();
        const cloudDeckMap = new Map(cloudData.decks.map((d) => [d.id, d]));
        const mergedDecks: Deck[] = [];
        const unsyncedLocalDecks: Deck[] = [];

        for (const localDeck of localDecks) {
          if (isDeckTombstoned(localDeck.id)) {
            continue;
          }
          const cloudDeck = cloudDeckMap.get(localDeck.id);
          if (!cloudDeck) {
            // Preserve local deck
            mergedDecks.push(localDeck);
            unsyncedLocalDecks.push(localDeck);
          } else {
            // Exists in both: do a SMART CARD-LEVEL MERGE so no card review is ever lost!
            const cloudCardsMap = new Map((cloudDeck.cards || []).map((c) => [c.id, c]));
            const localCardsMap = new Map((localDeck.cards || []).map((c) => [c.id, c]));
            const mergedCards: Flashcard[] = [];

            for (const localCard of localDeck.cards || []) {
              const cloudCard = cloudCardsMap.get(localCard.id);
              if (!cloudCard) {
                mergedCards.push(localCard);
              } else {
                const localReviewed = new Date(localCard.lastReviewedAt || 0).getTime();
                const cloudReviewed = new Date(cloudCard.lastReviewedAt || 0).getTime();
                const localRepetitions = localCard.sm2?.repetitions || 0;
                const cloudRepetitions = cloudCard.sm2?.repetitions || 0;

                if (localReviewed > cloudReviewed || localRepetitions > cloudRepetitions) {
                  mergedCards.push(localCard);
                } else if (cloudReviewed > localReviewed || cloudRepetitions > localRepetitions) {
                  mergedCards.push(cloudCard);
                } else {
                  const localUpdated = new Date(localCard.updatedAt || localCard.createdAt || 0).getTime();
                  const cloudUpdated = new Date(cloudCard.updatedAt || cloudCard.createdAt || 0).getTime();
                  mergedCards.push(localUpdated >= cloudUpdated ? localCard : cloudCard);
                }
              }
            }

            for (const cloudCard of cloudDeck.cards || []) {
              if (!localCardsMap.has(cloudCard.id)) {
                mergedCards.push(cloudCard);
              }
            }

            const updatedDeck: Deck = {
              ...cloudDeck,
              ...localDeck,
              cards: mergedCards,
              stats: computeDeckStats(mergedCards),
              updatedAt: new Date(
                Math.max(
                  new Date(localDeck.updatedAt || localDeck.createdAt || 0).getTime(),
                  new Date(cloudDeck.updatedAt || cloudDeck.createdAt || 0).getTime(),
                  Date.now()
                )
              ).toISOString()
            };
            mergedDecks.push(updatedDeck);
          }
        }

        // Include any cloud decks not present locally (respecting tombstones)
        const localDeckIdSet = new Set(localDecks.map((d) => d.id));
        for (const cloudDeck of cloudData.decks) {
          if (isDeckTombstoned(cloudDeck.id)) {
            continue;
          }
          if (!localDeckIdSet.has(cloudDeck.id)) {
            mergedDecks.push(cloudDeck);
          }
        }

        await deckService.setAllDecks(mergedDecks);

        if (cloudData.playlists) {
          await deckService.setAllPlaylists(cloudData.playlists);
        }

        // Sync preferences
        const cloudPrefs = cloudData.preferences || (await syncService.pullPreferences());
        if (cloudPrefs) {
          const mergedPrefs: UserPreferences = {
            ...get().preferences,
            ...cloudPrefs,
          };
          set({ preferences: mergedPrefs });
          if (typeof window !== 'undefined') {
            try {
              localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(mergedPrefs));
            } catch {}
          }
          if ((cloudPrefs as any).cardGroupFilters && typeof (cloudPrefs as any).cardGroupFilters === 'object') {
            set({ cardGroupFilters: (cloudPrefs as any).cardGroupFilters });
            if (typeof window !== 'undefined') {
              try {
                localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify((cloudPrefs as any).cardGroupFilters));
              } catch {}
            }
          }
        } else if (get().preferences) {
          await syncService.pushPreferences(get().preferences);
        }

        // Check for cloud active session checkpoint with timestamp & progress guard
        try {
          const remoteSession = cloudData.activeSession || (await syncService.fetchActiveSession());
          if (remoteSession && !remoteSession.isCompleted && remoteSession.cardsQueue && remoteSession.cardsQueue.length > 0 && remoteSession.currentIndex < remoteSession.cardsQueue.length && (remoteSession.currentIndex > 0 || remoteSession.results.length > 0)) {
            const currentLocal = get().activeSession || get().resumeAvailableSession;
            if (!currentLocal) {
              set({ resumeAvailableSession: remoteSession });
            } else {
              const localTime = new Date(currentLocal.updatedAt || 0).getTime();
              const remoteTime = new Date(remoteSession.updatedAt || 0).getTime();
              // Only adopt remote session if it is strictly newer AND has at least equal progress
              if (remoteTime > localTime && remoteSession.currentIndex >= currentLocal.currentIndex) {
                set({ resumeAvailableSession: remoteSession });
                if (get().activeSession?.id === remoteSession.id) {
                  set({ activeSession: remoteSession });
                }
              }
            }
          }
        } catch (e) {
          console.warn('Failed to fetch remote active session:', e);
        }

        // Sync historical study logs for cross-device analytics (Optimization #13: conditional pull)
        try {
          const localLogs = await deckService.getReviewLogs();
          let latestTimestamp: string | undefined = undefined;
          if (localLogs && localLogs.length > 0) {
            for (const l of localLogs) {
              const ts = l.timestamp || l.createdAt;
              if (ts && (!latestTimestamp || ts > latestTimestamp)) {
                latestTimestamp = ts;
              }
            }
          }

          const remoteLogs = await syncService.pullStudyLogs(latestTimestamp);
          if (remoteLogs && remoteLogs.length > 0) {
            const logMap = new Map();
            for (let i = 0; i < localLogs.length; i++) {
              const l = localLogs[i];
              const key = l.id || `${l.cardId}_${l.timestamp || l.createdAt || i}`;
              logMap.set(key, l);
            }
            for (let i = 0; i < remoteLogs.length; i++) {
              const r = remoteLogs[i];
              const key = r.id || `${r.cardId}_${r.createdAt || r.timestamp || i}`;
              if (!logMap.has(key)) {
                logMap.set(key, {
                  id: r.id,
                  cardId: r.cardId,
                  deckId: r.deckId,
                  mode: r.mode,
                  rating: r.rating,
                  userAnswer: r.userAnswer,
                  isCorrect: r.isCorrect,
                  timeSpentSeconds: r.timeSpentSeconds,
                  timestamp: r.createdAt || r.timestamp
                });
              }
            }
            await deckService.saveReviewLogs(Array.from(logMap.values()));
            await get().loadAnalytics();
          }
        } catch (e) {
          console.warn('Failed to sync study logs:', e);
        }

        const refreshedDecks = await deckService.getDecks();
        const refreshedPlaylists = await deckService.getPlaylists();
        set({
          decks: refreshedDecks,
          playlists: refreshedPlaylists,
          isLoadingDecks: false,
          syncStatus: 'synced',
          lastSyncedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
      } else if (cloudData && cloudData.isEmpty) {
        // Cloud is genuinely empty. If this device has local decks and cloud is available, upload initial seed!
        if (syncService.isCloudAvailable()) {
          const localDecks = await deckService.getDecks();
          const localPlaylists = await deckService.getPlaylists();
          if (localDecks.length > 0) {
            await syncService.migrateLocalToCloud(localDecks, localPlaylists);
          }
          if (get().preferences) {
            await syncService.pushPreferences(get().preferences);
          }
        }
        set({
          syncStatus: 'synced',
          lastSyncedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
      } else {
        // Cloud is unavailable or offline (network error / quota limit exceeded):
        // Silently preserve local IndexedDB data without throwing or attempting to overwrite!
        const localDecks = await deckService.getDecks();
        const localPlaylists = await deckService.getPlaylists();
        set({
          decks: localDecks,
          playlists: localPlaylists,
          isLoadingDecks: false,
          syncStatus: 'idle',
        });

      }
    } catch (err) {
      console.error('Failed to sync with cloud:', err);
      set({ syncStatus: 'error', isLoadingDecks: false });
    } finally {
      isSyncInProgress = false;
    }
  },

  

  resetLocalAndPullFromCloud: async () => {
    set({ syncStatus: 'syncing' });
    try {
      await deckService.clearLocalData();
      const { decks } = await syncService.pullAllDecksInBatches();
      if (decks && decks.length > 0) {
        await deckService.setAllDecks(decks);
      }
      try {
        const remoteLogs = await syncService.pullStudyLogs();
        if (remoteLogs && remoteLogs.length > 0) {
          await deckService.saveReviewLogs(remoteLogs);
        }
      } catch (e) {
        console.warn('Failed to pull review logs during cloud reset:', e);
      }
      await get().loadDecks();
      await get().loadAnalytics();
      set({
        syncStatus: 'synced',
        lastSyncedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
    } catch (err) {
      console.error('Failed to reset local and pull from cloud:', err);
      set({ syncStatus: 'error' });
    }
  },



  initPreferences: () => {
    if (typeof window === 'undefined') return;
    try {
      const stored = localStorage.getItem(PREFS_STORAGE_KEY);
      if (stored) {
        const parsed: UserPreferences = JSON.parse(stored);
        
        // Calculate streak
        const todayStr = new Date().toISOString().split('T')[0];
        let streak = parsed.studyStreak || 1;
        if (parsed.lastStudyDate) {
          const lastDate = new Date(parsed.lastStudyDate);
          const today = new Date(todayStr);
          const diffDays = Math.floor((today.getTime() - lastDate.getTime()) / (1000 * 60 * 60 * 24));
          if (diffDays > 1) {
            streak = 1; // streak reset
          }
        }

        const validTheme: ThemeType = (parsed.theme === 'navy' || parsed.theme === 'dark') ? parsed.theme : 'matcha';

        const merged: UserPreferences = {
          ...DEFAULT_PREFS,
          ...parsed,
          theme: validTheme,
          studyStreak: streak
        };

        if (parsed.examTrack) {
          set({ currentTrack: parsed.examTrack });
        }

        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-theme', validTheme);
        }

        soundEffects.setEnabled(merged.soundEnabled);
        set({ preferences: merged });
      } else {
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-theme', 'matcha');
        }
      }

      // Rehydrate independent card group filters (NDLE & NMAT strictly separated)
      let groupFilters = getInitialCardGroupFilters();
      if ((!groupFilters || Object.keys(groupFilters).length === 0 || groupFilters.nbcd?.name === DEFAULT_CARD_GROUP_FILTERS.nbcd.name) && (get().preferences as any)?.cardGroupFilters) {
        groupFilters = (get().preferences as any).cardGroupFilters;
      }

      let nmatFilters = NMAT_DEFAULT_CARD_GROUP_FILTERS;
      try {
        const rawNmat = localStorage.getItem(NMAT_GROUP_FILTERS_STORAGE_KEY);
        if (rawNmat) {
          const parsedNmat = JSON.parse(rawNmat);
          if (parsedNmat && typeof parsedNmat === 'object' && Object.keys(parsedNmat).length > 0) {
            nmatFilters = { ...NMAT_DEFAULT_CARD_GROUP_FILTERS, ...parsedNmat };
          }
        }
      } catch {}
      set({ cardGroupFilters: groupFilters, nmatGroupFilters: nmatFilters });

      // Rehydrate exam track and milestone banner
      if (typeof window !== 'undefined') {
        try {
          const directTrack = localStorage.getItem(EXAM_TRACK_STORAGE_KEY) as import('@/types').ExamTrack;
          if (directTrack === 'NMAT' || directTrack === 'NDLE') {
            set({ currentTrack: directTrack });
          } else if (get().preferences?.examTrack) {
            set({ currentTrack: get().preferences.examTrack });
          }
          const savedDismiss = localStorage.getItem(RND_BANNER_STORAGE_KEY);
          if (savedDismiss === 'true') {
            set({ dismissRndBanner: true });
          }
        } catch {}
      }

      // Check for in-progress session checkpoints and make them available for resumption
      const checkpoints: Record<string, StudySessionState> = {};
      if (typeof window !== 'undefined') {
        try {
          const keysToRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && (key.startsWith('nutrianki_deck_session_') || key.startsWith('nutriboard_practice_session_'))) {
              const val = localStorage.getItem(key);
              if (val) {
                try {
                  const parsed: StudySessionState = JSON.parse(val);
                  const isCompleted = parsed.isCompleted || (parsed.cardsQueue && parsed.cardsQueue.length > 0 && parsed.currentIndex >= parsed.cardsQueue.length);
                  if (parsed && !isCompleted && (parsed.currentIndex > 0 || (parsed.results || []).length > 0)) {
                    checkpoints[parsed.deckId] = parsed;
                  } else {
                    keysToRemove.push(key);
                  }
                } catch {
                  keysToRemove.push(key);
                }
              }
            }
          }
          keysToRemove.forEach((k) => localStorage.removeItem(k));
        } catch {}
      }

      const storedSession = typeof window !== 'undefined' ? localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY) : null;
      let parsedSession: StudySessionState | null = null;
      if (storedSession) {
        try {
          parsedSession = JSON.parse(storedSession);
          const isCompleted = parsedSession && (parsedSession.isCompleted || (parsedSession.cardsQueue && parsedSession.cardsQueue.length > 0 && parsedSession.currentIndex >= parsedSession.cardsQueue.length));
          if (parsedSession && !isCompleted && (parsedSession.currentIndex > 0 || (parsedSession.results || []).length > 0)) {
            checkpoints[parsedSession.deckId] = parsedSession;
          } else {
            localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
            parsedSession = null;
          }
        } catch {
          localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
          parsedSession = null;
        }
      }

      set({
        resumeAvailableSession: parsedSession,
        deckCheckpoints: checkpoints
      });


    } catch {
      // Use defaults
    }
  },


  setTheme: (theme) => {
    get().updatePreferences({ theme });
  },

  updatePreferences: (updates) => {
    const updated = { ...get().preferences, ...updates };
    soundEffects.setEnabled(updated.soundEnabled);
    if (updates.examTrack) {
      set({ currentTrack: updates.examTrack });
      try {
        localStorage.setItem(EXAM_TRACK_STORAGE_KEY, updates.examTrack);
      } catch {}
    }
    set({ preferences: updated });
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(updated));
        if (updated.theme) {
          document.documentElement.setAttribute('data-theme', updated.theme);
          if (updated.theme === 'dark') {
            document.documentElement.classList.add('dark');
          } else {
            document.documentElement.classList.remove('dark');
          }
        }
      } catch (e) {
        console.error('Failed to save preferences to localStorage:', e);
      }
    }
    if (get().user) {
      syncService.pushPreferences(updated).catch((err) => console.error('Cloud sync preferences error:', err));
    }
  },

  updateGroupFilterConfig: (groupId, updates) => {
    set((state) => {
      if (state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId]) {
        const current = state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId];
        const updated = {
          ...state.nmatGroupFilters,
          [groupId]: { ...current, ...updates }
        };
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(NMAT_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
          } catch {}
        }
        return { nmatGroupFilters: updated };
      }

      const current = state.cardGroupFilters[groupId] || DEFAULT_CARD_GROUP_FILTERS[groupId];
      if (!current) return state;
      const updated = {
        ...state.cardGroupFilters,
        [groupId]: {
          ...current,
          ...updates
        }
      };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
      }
      return { cardGroupFilters: updated };
    });
  },

  updatePracticeAreaName: (groupId, newName) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    set((state) => {
      if (state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId]) {
        const current = state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId];
        const updated = {
          ...state.nmatGroupFilters,
          [groupId]: { ...current, name: trimmed }
        };
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(NMAT_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
          } catch {}
        }
        return { nmatGroupFilters: updated };
      }

      const current = state.cardGroupFilters[groupId] || DEFAULT_CARD_GROUP_FILTERS[groupId];
      if (!current) return state;
      const updated = {
        ...state.cardGroupFilters,
        [groupId]: {
          ...current,
          name: trimmed
        }
      };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
      }
      return { cardGroupFilters: updated };
    });
  },

  deletePracticeArea: async (groupId) => {
    const { decks, updateCard } = get();
    const isNmatGroup = Boolean(get().nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId]);
    const groupToDelete = isNmatGroup ? get().nmatGroupFilters[groupId] : get().cardGroupFilters[groupId];

    if (isNmatGroup) {
      set((state) => {
        const nextFilters = { ...state.nmatGroupFilters };
        delete nextFilters[groupId];
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(NMAT_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(nextFilters));
          } catch {}
        }
        return { nmatGroupFilters: nextFilters };
      });
    } else {
      set((state) => {
        const nextFilters = { ...state.cardGroupFilters };
        delete nextFilters[groupId];
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(nextFilters));
          } catch {}
        }
        return { cardGroupFilters: nextFilters };
      });
    }

    for (const deck of decks) {
      if (isNmatGroup !== isNmatDeck(deck)) continue;
      for (const card of deck.cards || []) {
        let isAssociated = false;
        if (card.practiceAreaId === groupId) {
          isAssociated = true;
        } else if (!card.practiceAreaId && !card.unassigned && groupToDelete) {
          if (groupToDelete.nmatSubject && resolveNmatCardSubject(card, deck.category) === groupToDelete.nmatSubject) {
            isAssociated = true;
          } else if (groupToDelete.ndleSubject && resolveCardSubject(card, deck.category) === groupToDelete.ndleSubject) {
            isAssociated = true;
          } else if (groupToDelete.category && (deck.category === groupToDelete.category || (card.tags || []).some(t => t.toLowerCase() === groupToDelete.category?.toLowerCase()))) {
            isAssociated = true;
          }
        }

        if (isAssociated) {
          await updateCard(deck.id, card.id, {
            practiceAreaId: 'unassigned',
            unassigned: true
          });
        }
      }
    }
  },

  assignCardToPracticeArea: async (deckId, cardId, practiceAreaId) => {
    const { cardGroupFilters, nmatGroupFilters, updateCard } = get();
    const targetGroup = nmatGroupFilters[practiceAreaId] || cardGroupFilters[practiceAreaId];
    const updates: Partial<Flashcard> = {
      practiceAreaId,
      unassigned: false
    };
    if (targetGroup?.nmatSubject) {
      updates.nmatSubject = targetGroup.nmatSubject;
    } else if (targetGroup?.ndleSubject) {
      updates.ndleSubject = targetGroup.ndleSubject;
    }
    await updateCard(deckId, cardId, updates);
  },

  unassignCardFromPracticeArea: async (deckId, cardId) => {
    const { updateCard } = get();
    await updateCard(deckId, cardId, {
      practiceAreaId: 'unassigned',
      unassigned: true
    });
  },

  addGroupFilterItem: (groupId, { label, tag }) => {
    set((state) => {
      const isNmatGroup = Boolean(state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId]);
      const current = isNmatGroup
        ? (state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId])
        : (state.cardGroupFilters[groupId] || DEFAULT_CARD_GROUP_FILTERS[groupId]);
      if (!current) return state;
      const newFilter: CardGroupFilterItem = {
        id: `custom-filter-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        label: label.trim(),
        tag: tag.trim().toLowerCase(),
        enabled: true
      };
      if (isNmatGroup) {
        const updated = {
          ...state.nmatGroupFilters,
          [groupId]: { ...current, filters: [...(current.filters || []), newFilter] }
        };
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(NMAT_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
          } catch {}
        }
        return { nmatGroupFilters: updated };
      }
      const updated = {
        ...state.cardGroupFilters,
        [groupId]: { ...current, filters: [...(current.filters || []), newFilter] }
      };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
      }
      return { cardGroupFilters: updated };
    });
  },

  removeGroupFilterItem: (groupId, filterId) => {
    set((state) => {
      const isNmatGroup = Boolean(state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId]);
      const current = isNmatGroup
        ? (state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId])
        : (state.cardGroupFilters[groupId] || DEFAULT_CARD_GROUP_FILTERS[groupId]);
      if (!current) return state;
      if (isNmatGroup) {
        const updated = {
          ...state.nmatGroupFilters,
          [groupId]: { ...current, filters: (current.filters || []).filter(f => f.id !== filterId) }
        };
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(NMAT_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
          } catch {}
        }
        return { nmatGroupFilters: updated };
      }
      const updated = {
        ...state.cardGroupFilters,
        [groupId]: { ...current, filters: (current.filters || []).filter(f => f.id !== filterId) }
      };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
      }
      return { cardGroupFilters: updated };
    });
  },

  toggleGroupFilterItem: (groupId, filterId, enabled) => {
    set((state) => {
      const isNmatGroup = Boolean(state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId]);
      const current = isNmatGroup
        ? (state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId])
        : (state.cardGroupFilters[groupId] || DEFAULT_CARD_GROUP_FILTERS[groupId]);
      if (!current) return state;
      const nextFilters = (current.filters || []).map(f =>
        f.id === filterId ? { ...f, enabled: enabled !== undefined ? enabled : !f.enabled } : f
      );
      if (isNmatGroup) {
        const updated = {
          ...state.nmatGroupFilters,
          [groupId]: { ...current, filters: nextFilters }
        };
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(NMAT_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
          } catch {}
        }
        return { nmatGroupFilters: updated };
      }
      const updated = {
        ...state.cardGroupFilters,
        [groupId]: { ...current, filters: nextFilters }
      };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
      }
      return { cardGroupFilters: updated };
    });
  },

  reorderGroupFilterItems: (groupId, filterIds) => {
    set((state) => {
      const isNmatGroup = Boolean(state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId]);
      const current = isNmatGroup
        ? (state.nmatGroupFilters[groupId] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId])
        : (state.cardGroupFilters[groupId] || DEFAULT_CARD_GROUP_FILTERS[groupId]);
      if (!current) return state;
      const filterMap = new Map((current.filters || []).map(f => [f.id, f]));
      const reordered: CardGroupFilterItem[] = [];
      for (const id of filterIds) {
        const item = filterMap.get(id);
        if (item) {
          reordered.push(item);
          filterMap.delete(id);
        }
      }
      for (const rem of filterMap.values()) {
        reordered.push(rem);
      }
      if (isNmatGroup) {
        const updated = {
          ...state.nmatGroupFilters,
          [groupId]: { ...current, filters: reordered }
        };
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(NMAT_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
          } catch {}
        }
        return { nmatGroupFilters: updated };
      }
      const updated = {
        ...state.cardGroupFilters,
        [groupId]: { ...current, filters: reordered }
      };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
      }
      return { cardGroupFilters: updated };
    });
  },

  resetGroupFilterConfig: (groupId) => {
    set((state) => {
      const nmatDef = NMAT_DEFAULT_CARD_GROUP_FILTERS[groupId];
      if (nmatDef) {
        const updated = { ...state.nmatGroupFilters, [groupId]: { ...nmatDef } };
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(NMAT_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
          } catch {}
        }
        return { nmatGroupFilters: updated };
      }
      const def = DEFAULT_CARD_GROUP_FILTERS[groupId];
      if (!def) return state;
      const updated = {
        ...state.cardGroupFilters,
        [groupId]: { ...def }
      };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
      }
      return { cardGroupFilters: updated };
    });
  },

  resetAllGroupFilters: () => {
    if (get().currentTrack === 'NMAT') {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(NMAT_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(NMAT_DEFAULT_CARD_GROUP_FILTERS));
        } catch {}
      }
      set({ nmatGroupFilters: NMAT_DEFAULT_CARD_GROUP_FILTERS });
      return;
    }
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(CARD_GROUP_FILTERS_STORAGE_KEY, JSON.stringify(DEFAULT_CARD_GROUP_FILTERS));
      } catch {}
    }
    set({ cardGroupFilters: DEFAULT_CARD_GROUP_FILTERS });
  },

  loadDecks: async () => {
    // Only display full loading state on initial cold start when no decks are present in memory
    if (get().decks.length === 0) {
      set({ isLoadingDecks: true });
    }
    try {
      const decks = await deckService.getDecks();
      const playlists = await deckService.getPlaylists();
      set({ decks, playlists, isLoadingDecks: false });
    } catch (err) {
      console.error('Failed to load decks/playlists:', err);
      set({ isLoadingDecks: false });
    }
  },

  loadPlaylists: async () => {
    try {
      const playlists = await deckService.getPlaylists();
      set({ playlists });
    } catch (err) {
      console.error('Failed to load playlists:', err);
    }
  },

  createPlaylist: async (playlistData) => {
    const created = await deckService.createPlaylist(playlistData);
    await get().loadPlaylists();
    markSelfPushStart();
    syncService.pushPlaylistsToCloud(get().playlists).catch(console.error).finally(markSelfPushEnd);
    return created;
  },

  updatePlaylist: async (id, updates) => {
    await deckService.updatePlaylist(id, updates);
    await get().loadPlaylists();
    markSelfPushStart();
    syncService.pushPlaylistsToCloud(get().playlists).catch(console.error).finally(markSelfPushEnd);
  },

  deletePlaylist: async (id) => {
    await deckService.deletePlaylist(id);
    await get().loadPlaylists();
    markSelfPushStart();
    syncService.deletePlaylistFromCloud(id).catch(console.error).finally(markSelfPushEnd);
  },

  startPlaylistSession: async (playlistId, mode, shuffle = true) => {
    let playlist = get().playlists.find(p => p.id === playlistId);
    if (!playlist) {
      const playlists = await deckService.getPlaylists();
      playlist = playlists.find(p => p.id === playlistId);
    }
    if (!playlist) {
      throw new Error('Playlist not found!');
    }

    const allDecks = get().decks.length > 0 ? get().decks : await deckService.getDecks();
    const activeTrackIsNmat = playlist.track ? playlist.track === 'NMAT' : get().currentTrack === 'NMAT';
    const includedDecks = allDecks.filter(d => {
      if (!playlist!.deckIds.includes(d.id)) return false;
      return isNmatDeck(d) === activeTrackIsNmat;
    });

    let aggregatedCards: Flashcard[] = [];
    includedDecks.forEach(d => {
      aggregatedCards.push(...(d.cards || []));
    });

    if (aggregatedCards.length === 0) {
      throw new Error('No flashcards found in the selected playlist decks!');
    }

    if (shuffle || mode === 'multiple-choice' || mode === 'identification' || mode === 'blitz-marathon') {
      aggregatedCards = shuffleArray(aggregatedCards);
    }

    const { preferences } = get();
    const timerDuration = mode === 'blitz-marathon' ? 15 : preferences.timerDuration;
    const sessionId = `sess-${playlist.id}-${Date.now()}`;

    const newSession: StudySessionState = {
      id: sessionId,
      deckId: playlist.id,
      deckTitle: `Playlist: ${playlist.title}`,
      mode,
      cardsQueue: aggregatedCards,
      currentIndex: 0,
      results: [],
      startTime: Date.now(),
      isCompleted: false,
      timerDurationSeconds: timerDuration,
      updatedAt: new Date().toISOString()
    };

    set({
      activeDeckId: playlist.id,
      activeSession: newSession,
      resumeAvailableSession: null,
      saveStatus: 'idle'
    });

    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(newSession));
      } catch {}
    }

    if (get().user) {
      syncService.saveSessionCheckpoint(newSession).catch((err) =>
        console.warn('Failed to save initial playlist session checkpoint:', err)
      );
    }
  },

  setActiveDeckId: (id) => set({ activeDeckId: id }),

  createDeck: async (deckData, initialCards) => {
    const track = (deckData as any).track || get().currentTrack;
    const created = await deckService.createDeck({ ...deckData, track }, initialCards);
    removeDeletedDeckTombstone(created.id);
    await get().loadDecks();
    markSelfPushStart();
    syncService.pushDeckToCloud(created).catch((err) => console.error('Sync createDeck error:', err)).finally(markSelfPushEnd);
    return created;
  },

  updateDeck: async (id, updates) => {
    await deckService.updateDeck(id, updates);
    await get().loadDecks();
    const updated = get().decks.find((d) => d.id === id);
    if (updated) {
      markSelfPushStart();
      syncService.pushDeckToCloud(updated).catch((err) => console.error('Sync updateDeck error:', err)).finally(markSelfPushEnd);
    }
  },

  deleteDeck: async (id) => {
    // 1. Instant optimistic UI deletion from memory (< 16ms)
    const prevDecks = get().decks;
    const remainingDecks = prevDecks.filter((d) => d.id !== id);

    const updates: Partial<NutriStore> = {
      decks: remainingDecks,
    };
    if (get().activeDeckId === id) {
      updates.activeDeckId = null;
    }
    if (get().activeSession?.deckId === id) {
      updates.activeSession = null;
      updates.resumeAvailableSession = null;
    }
    if (get().playlists) {
      updates.playlists = get().playlists.map((p) => ({
        ...p,
        deckIds: (p.deckIds || []).filter((did) => did !== id),
      }));
    }
    set(updates);

    // 2. Add to local tombstones so sync pulls NEVER resurrect it
    addDeletedDeckTombstone(id);

    // 3. Persist local IndexedDB deletion
    await deckService.deleteDeck(id);

    // 4. Await cloud deletion with guard
    markSelfPushStart();
    try {
      await syncService.deleteDeckFromCloud(id);
    } catch (err) {
      console.error('Sync deleteDeck error:', err);
    } finally {
      markSelfPushEnd();
    }
  },

  resetDecks: async () => {
    await deckService.resetToDefaultDecks();
    await get().loadDecks();
    const decks = get().decks;
    const playlists = get().playlists;
    markSelfPushStart();
    syncService.migrateLocalToCloud(decks, playlists).catch((err) => console.error('Sync reset error:', err)).finally(markSelfPushEnd);
  },

  importMultipleDecks: async (newDecks) => {
    for (const d of newDecks) {
      removeDeletedDeckTombstone(d.id);
    }
    await deckService.importMultipleDecks(newDecks);
    await get().loadDecks();
    markSelfPushStart();
    try {
      for (const d of newDecks) {
        await syncService.pushDeckToCloud(d).catch((err) => console.error('Sync import error:', err));
      }
    } finally {
      markSelfPushEnd();
    }
  },

  importQuizletFoodServiceDeck: async () => {
    const deck = await deckService.importQuizletFoodServiceDeck();
    await get().loadDecks();
    markSelfPushStart();
    syncService.pushDeckToCloud(deck).catch(console.error).finally(markSelfPushEnd);
    return deck;
  },

  addCard: async (deckId, cardData) => {
    await deckService.addCard(deckId, cardData);
    await get().loadDecks();
    const d = get().decks.find((deck) => deck.id === deckId);
    if (d) {
      markSelfPushStart();
      syncService.pushDeckToCloud(d).catch(console.error).finally(markSelfPushEnd);
    }
  },

  updateCard: async (deckId, cardId, updates) => {
    await deckService.updateCard(deckId, cardId, updates);
    await get().loadDecks();
    const d = get().decks.find((deck) => deck.id === deckId);
    if (d) {
      markSelfPushStart();
      syncService.pushDeckToCloud(d).catch(console.warn).finally(markSelfPushEnd);
    }

    // Also update current card in active session if active
    const { activeSession } = get();
    if (activeSession) {
      const updatedQueue = activeSession.cardsQueue.map((c) =>
        c.id === cardId ? { ...c, ...updates, updatedAt: new Date().toISOString() } : c
      );
      set({
        activeSession: {
          ...activeSession,
          cardsQueue: updatedQueue
        }
      });
    }
  },

  deleteCard: async (deckId, cardId) => {
    await deckService.deleteCard(deckId, cardId);
    await get().loadDecks();
    const d = get().decks.find((deck) => deck.id === deckId);
    if (d) {
      markSelfPushStart();
      syncService.pushDeckToCloud(d).catch(console.warn).finally(markSelfPushEnd);
    }
  },

  saveCardNote: async (deckId, cardId, note) => {
    const updatedCard = await deckService.saveCardNote(deckId, cardId, note);
    await get().loadDecks();
    syncService.syncCardReview(deckId, updatedCard).catch((err) => console.warn('Cloud sync note error:', err));
    
    // Also update current card in active session if active
    const { activeSession } = get();
    if (activeSession) {
      const updatedQueue = activeSession.cardsQueue.map(c => 
        c.id === cardId ? { ...c, userNotes: note } : c
      );
      set({
        activeSession: {
          ...activeSession,
          cardsQueue: updatedQueue
        }
      });
    }
  },

  analytics: null,

  loadAnalytics: async () => {
    try {
      const data = await deckService.getAnalyticsData(get().preferences.dailyGoal);
      set({ analytics: data });
    } catch (err) {
      console.error('Failed to load analytics:', err);
    }
  },

  startStudySession: async (deckId, mode, filterDueOnly = false, options) => {
    // If startFresh is explicitly requested, clear any saved checkpoint first
    if (options?.startFresh) {
      get().clearDeckCheckpoint(deckId);
    }

    const { activeSession, resumeAvailableSession, deckCheckpoints } = get();
    const isSessionIncomplete = (s: StudySessionState | null | undefined): s is StudySessionState => {
      return Boolean(s && !s.isCompleted && (!s.cardsQueue || s.currentIndex < s.cardsQueue.length));
    };

    const existingCandidate = options?.startFresh
      ? null
      : isSessionIncomplete(activeSession?.deckId === deckId ? activeSession : null)
      ? activeSession
      : isSessionIncomplete(deckCheckpoints[deckId])
      ? deckCheckpoints[deckId]
      : isSessionIncomplete(resumeAvailableSession?.deckId === deckId ? resumeAvailableSession : null)
      ? resumeAvailableSession
      : get().getDeckCheckpoint(deckId);

    const existing = isSessionIncomplete(existingCandidate) ? existingCandidate : null;

    const shouldResume = options?.resume || (Boolean(existing) && existing?.mode === mode && !options?.startFresh);

    if (
      shouldResume &&
      existing &&
      (!existing.cardsQueue || existing.currentIndex < existing.cardsQueue.length) &&
      !options?.searchQuery &&
      (!options?.filter || options.filter === existing.activeFilter) &&
      (existing.currentIndex > 0 || (existing.results || []).length > 0)
    ) {
      set({
        activeDeckId: deckId,
        activeSession: existing,
        resumeAvailableSession: null,
        saveStatus: 'idle'
      });
      return;
    }

    let deck = get().decks.find(d => d.id === deckId);
    if (!deck) {
      deck = await deckService.getDeckById(deckId) || undefined;
    }
    if (!deck || (deck.cards || []).length === 0) {
      throw new Error('This deck has no cards to study!');
    }

    let cards = [...(deck.cards || [])];
    const searchQuery = (options?.searchQuery || '').trim().toLowerCase();
    if (searchQuery) {
      cards = cards.filter(c =>
        (c.front || '').toLowerCase().includes(searchQuery) ||
        (c.back || '').toLowerCase().includes(searchQuery) ||
        (c.rationale || '').toLowerCase().includes(searchQuery) ||
        (c.tags || []).some(t => t.toLowerCase().includes(searchQuery))
      );
    }

    if (filterDueOnly || options?.filter === 'due') {
      const now = new Date();
      const dueCards = cards.filter(c => !c.lastReviewedAt || new Date(c.sm2.dueDate) <= now);
      if (dueCards.length > 0) {
        cards = dueCards;
      }
    } else if (options?.filter === 'unseen') {
      const unseen = cards.filter(c => !c.lastReviewedAt || (c.sm2?.repetitions || 0) === 0);
      if (unseen.length > 0) cards = unseen;
    } else if (options?.filter === 'learning') {
      const learning = cards.filter(c => (c.sm2?.repetitions || 0) > 0 && (c.sm2?.interval || 0) < 4);
      if (learning.length > 0) cards = learning;
    } else if (options?.filter === 'developing') {
      const dev = cards.filter(c => (c.sm2?.interval || 0) >= 4 && (c.sm2?.interval || 0) < 21);
      if (dev.length > 0) cards = dev;
    } else if (options?.filter === 'mastered') {
      const mastered = cards.filter(c => (c.sm2?.interval || 0) >= 21 || (c.sm2?.repetitions || 0) >= 4);
      if (mastered.length > 0) cards = mastered;
    } else if (options?.filter === 'wrong') {
      const wrongCardIds = new Set<string>();
      if (existing) {
        (existing.results || []).filter(r => !r.isCorrect || r.rating === 'again' || r.rating === 'hard').forEach(r => wrongCardIds.add(r.cardId));
      }
      try {
        const logs = await deckService.getReviewLogs();
        logs.filter(l => !l.isCorrect || l.rating === 'again' || l.rating === 'hard').forEach(l => wrongCardIds.add(l.cardId));
      } catch {}
      const wrong = cards.filter(c => wrongCardIds.has(c.id) || (c.lastReviewedAt && (c.sm2?.repetitions || 0) === 0));
      if (wrong.length > 0) cards = wrong;
    }

    // Sort cards
    if (options?.sort === 'newest') {
      cards.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    } else if (options?.sort === 'progress-asc') {
      cards.sort((a, b) => (a.sm2?.repetitions || 0) - (b.sm2?.repetitions || 0));
    } else if (options?.sort === 'progress-desc') {
      cards.sort((a, b) => (b.sm2?.repetitions || 0) - (a.sm2?.repetitions || 0));
    } else if (options?.sort === 'difficulty') {
      const diffOrder: Record<string, number> = { hard: 1, medium: 2, easy: 3 };
      cards.sort((a, b) => (diffOrder[a.difficulty || 'medium'] || 2) - (diffOrder[b.difficulty || 'medium'] || 2));
    } else if (options?.sort === 'alphabetical') {
      cards.sort((a, b) => (a.front || '').localeCompare(b.front || ''));
    } else if (options?.sort === 'most-reviewed') {
      cards.sort((a, b) => (b.sm2?.repetitions || 0) - (a.sm2?.repetitions || 0));
    } else if (mode === 'multiple-choice' || mode === 'identification' || mode === 'blitz-marathon') {
      // Shuffle cards for quiz modes by default
      cards = shuffleArray(cards);
    }

    const { preferences } = get();
    const timerDuration = mode === 'blitz-marathon' ? 15 : preferences.timerDuration;
    const sessionId = `sess-${deckId}-${Date.now()}`;

    const newSession: StudySessionState = {
      id: sessionId,
      deckId,
      deckTitle: deck.title,
      mode,
      activeSort: options?.sort || 'default',
      activeFilter: options?.filter || (filterDueOnly ? 'due' : 'all'),
      searchFilter: searchQuery || undefined,
      sparkleStyle: preferences.sparkleStyle || 'clinical',
      cardsQueue: cards,
      currentIndex: 0,
      results: [],
      startTime: Date.now(),
      isCompleted: false,
      timerDurationSeconds: timerDuration,
      updatedAt: new Date().toISOString()
    };

    set((state) => ({
      activeDeckId: deckId,
      activeSession: newSession,
      resumeAvailableSession: null,
      deckCheckpoints: {
        ...state.deckCheckpoints,
        [deckId]: newSession
      },
      saveStatus: 'idle'
    }));

    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(newSession));
        localStorage.setItem(`nutrianki_deck_session_${deckId}`, JSON.stringify(newSession));
      } catch {}
    }

    if (get().user) {
      syncService.saveSessionCheckpoint(newSession).catch((err) =>
        console.warn('Failed to save initial study session checkpoint:', err)
      );
    }
  },

  startPracticeAreaSession: async (subject, options) => {
    const { decks, activeSession, resumeAvailableSession, preferences, cardGroupFilters, nmatGroupFilters } = get();
    const isNmatSubj = isNmatSubjectName(subject);
    const config = isNmatSubj
      ? NMAT_SUBJECT_CONFIGS[subject]
      : NDLE_SUBJECT_CONFIGS[subject as NDLESubject];
    const code = config?.code || (isNmatSubj ? 'VERB' : 'NBCD');
    const practiceDeckId = `practice-area-${code}`;
    const practiceStorageKey = `nutriboard_practice_session_${code}`;
    const groupKey = isNmatSubj
      ? getNmatGroupKeyFromCode(code)
      : (code === 'NBCD' ? 'nbcd' : code === 'CPHN' ? 'cphn' : 'ffss');
    const groupConfig = isNmatSubj
      ? (nmatGroupFilters[groupKey] || NMAT_DEFAULT_CARD_GROUP_FILTERS[groupKey])
      : (cardGroupFilters[groupKey] || DEFAULT_CARD_GROUP_FILTERS[groupKey]);

    const mode = options?.mode || 'multiple-choice';
    const sort = options?.sort || groupConfig?.activeSort || 'default';
    const filter = options?.filter || (options?.missedOnly ? 'wrong' : (groupConfig?.stageFilter || 'all'));
    const searchQuery = (options?.searchQuery || groupConfig?.searchQuery || '').trim().toLowerCase();

    // If startFresh is explicitly requested, clear existing checkpoint
    if (options?.startFresh) {
      get().clearDeckCheckpoint(practiceDeckId);
      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem(practiceStorageKey);
          localStorage.removeItem(`nutrianki_deck_session_${practiceDeckId}`);
        } catch {}
      }
    }

    // Check if user already has an in-progress session for THIS practice area
    let existingSession: StudySessionState | null = null;
    if (!options?.startFresh) {
      const isCandidateValid = (s: StudySessionState | null | undefined): s is StudySessionState => {
        return Boolean(s && s.practiceArea === subject && !s.isCompleted && s.cardsQueue && s.cardsQueue.length > 0 && s.currentIndex < s.cardsQueue.length);
      };

      if (isCandidateValid(activeSession)) {
        existingSession = activeSession;
      } else if (isCandidateValid(resumeAvailableSession)) {
        existingSession = resumeAvailableSession;
      } else {
        const cp = get().getDeckCheckpoint(practiceDeckId);
        if (isCandidateValid(cp)) {
          existingSession = cp;
        } else if (typeof window !== 'undefined') {
          try {
            const stored = localStorage.getItem(practiceStorageKey);
            if (stored) {
              const parsed = JSON.parse(stored) as StudySessionState;
              if (isCandidateValid(parsed)) {
                existingSession = parsed;
              } else {
                localStorage.removeItem(practiceStorageKey);
              }
            }
          } catch {}
        }
      }
    }

    const shouldResume = options?.resume || (Boolean(existingSession) && !options?.startFresh && !options?.missedOnly && filter !== 'wrong' && !searchQuery);

    if (shouldResume && existingSession && (existingSession.currentIndex > 0 || (existingSession.results || []).length > 0)) {
      set({
        activeDeckId: practiceDeckId,
        activeSession: existingSession,
        resumeAvailableSession: null,
        saveStatus: 'idle'
      });
      return;
    }

    // Gather cards strictly belonging to this practice area (strictly isolated by track)
    let subjectCards: Flashcard[] = isNmatSubj
      ? getNmatSubjectCards(subject, decks)
      : getSubjectCards(subject as NDLESubject, decks);

    if (subjectCards.length === 0) {
      throw new Error(`No practice questions found for ${subject}.`);
    }

    // Handle Missed / Wrong answers filter
    if (options?.missedOnly || filter === 'wrong') {
      let logs: StudyLogEntry[] = [];
      try {
        logs = await deckService.getReviewLogs();
      } catch {}

      const wrongCards = isNmatSubj
        ? getNmatSubjectMissedCards(subject, decks, logs, existingSession?.results, activeSession?.results)
        : getSubjectMissedCards(subject as NDLESubject, decks, logs, existingSession?.results, activeSession?.results);

      if (wrongCards.length > 0) {
        subjectCards = wrongCards;
      } else {
        throw new Error(`No wrong answers recorded for ${config ? config.shortTitle : subject} yet! All your responses in this subject are correct.`);
      }
    }

    // Apply text search filtering if user entered text
    if (searchQuery) {
      const filteredBySearch = subjectCards.filter(c =>
        (c.front || '').toLowerCase().includes(searchQuery) ||
        (c.back || '').toLowerCase().includes(searchQuery) ||
        (c.rationale || '').toLowerCase().includes(searchQuery) ||
        (c.tags || []).some(t => t.toLowerCase().includes(searchQuery))
      );
      if (filteredBySearch.length > 0) {
        subjectCards = filteredBySearch;
      }
    }

    // Apply group-specific sub-filters (tags)
    if (groupConfig?.filters && groupConfig.filters.length > 0 && !options?.missedOnly && filter !== 'wrong') {
      const enabledFilters = groupConfig.filters.filter(f => f.enabled);
      if (enabledFilters.length < groupConfig.filters.length && enabledFilters.length > 0) {
        const enabledTags = enabledFilters.map(f => f.tag.toLowerCase().trim()).filter(Boolean);
        const filteredByTags = subjectCards.filter(c => {
          const cTags = (c.tags || []).map(t => t.toLowerCase());
          const cFront = (c.front || '').toLowerCase();
          const cBack = (c.back || '').toLowerCase();
          const cRationale = (c.rationale || '').toLowerCase();

          return enabledTags.some(t =>
            cTags.some(tag => tag.includes(t) || t.includes(tag)) ||
            cFront.includes(t) ||
            cBack.includes(t) ||
            cRationale.includes(t)
          );
        });
        if (filteredByTags.length > 0) {
          subjectCards = filteredByTags;
        }
      }
    }

    // Apply progress filter segment (if not already filtered by wrong)
    if (filter !== 'wrong' && !options?.missedOnly) {
      if (filter === 'unseen') {
        const unseen = subjectCards.filter(c => !c.lastReviewedAt || (c.sm2?.repetitions || 0) === 0);
        if (unseen.length > 0) subjectCards = unseen;
      } else if (filter === 'learning') {
        const learning = subjectCards.filter(c => (c.sm2?.repetitions || 0) > 0 && (c.sm2?.interval || 0) < 4);
        if (learning.length > 0) subjectCards = learning;
      } else if (filter === 'developing') {
        const dev = subjectCards.filter(c => (c.sm2?.interval || 0) >= 4 && (c.sm2?.interval || 0) < 21);
        if (dev.length > 0) subjectCards = dev;
      } else if (filter === 'mastered') {
        const mastered = subjectCards.filter(c => (c.sm2?.interval || 0) >= 21 || (c.sm2?.repetitions || 0) >= 4);
        if (mastered.length > 0) subjectCards = mastered;
      } else if (filter === 'due') {
        const now = new Date();
        const due = subjectCards.filter(c => !c.lastReviewedAt || new Date(c.sm2?.dueDate || 0) <= now);
        if (due.length > 0) subjectCards = due;
      }
    }

    // Prioritization for targeted practice sets (e.g. standard 30-question NDLE exam set)
    // Ensures questions completed recently do not repeat immediately, prioritizing unseen & due cards
    if (options?.limit && options.limit > 0 && !options?.missedOnly && filter !== 'wrong') {
      const nowMs = Date.now();
      const recentThresholdMs = 2 * 60 * 60 * 1000; // 2 hours

      const tier1: Flashcard[] = []; // Unseen or due cards
      const tier2: Flashcard[] = []; // Prior reviews (not recent)
      const tier3: Flashcard[] = []; // Very recently reviewed (< 2 hours, e.g. just answered in missed drill)

      for (const card of subjectCards) {
        const lastRev = card.lastReviewedAt ? new Date(card.lastReviewedAt).getTime() : 0;
        const isVeryRecent = lastRev > 0 && (nowMs - lastRev) < recentThresholdMs;
        const isUnseen = !card.lastReviewedAt || (card.sm2?.repetitions || 0) === 0;
        const isDue = card.sm2?.dueDate ? new Date(card.sm2.dueDate).getTime() <= nowMs : true;

        if (isVeryRecent) {
          tier3.push(card);
        } else if (isUnseen || isDue) {
          tier1.push(card);
        } else {
          tier2.push(card);
        }
      }

      // Sort tier 2 by oldest reviewed first so stale cards come before fresher ones
      tier2.sort((a, b) => {
        const tA = a.lastReviewedAt ? new Date(a.lastReviewedAt).getTime() : 0;
        const tB = b.lastReviewedAt ? new Date(b.lastReviewedAt).getTime() : 0;
        return tA - tB;
      });

      const prioritizedPool = [
        ...shuffleArray(tier1),
        ...tier2,
        ...tier3
      ];

      subjectCards = prioritizedPool.slice(0, options.limit);
    }

    // Apply sorting
    if (sort === 'newest') {
      subjectCards.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    } else if (sort === 'progress-asc') {
      subjectCards.sort((a, b) => (a.sm2?.repetitions || 0) - (b.sm2?.repetitions || 0));
    } else if (sort === 'progress-desc') {
      subjectCards.sort((a, b) => (b.sm2?.repetitions || 0) - (a.sm2?.repetitions || 0));
    } else if (sort === 'difficulty') {
      const diffOrder: Record<string, number> = { hard: 1, medium: 2, easy: 3 };
      subjectCards.sort((a, b) => (diffOrder[a.difficulty || 'medium'] || 2) - (diffOrder[b.difficulty || 'medium'] || 2));
    } else if (sort === 'alphabetical') {
      subjectCards.sort((a, b) => (a.front || '').localeCompare(b.front || ''));
    } else if (sort === 'most-reviewed') {
      subjectCards.sort((a, b) => (b.sm2?.repetitions || 0) - (a.sm2?.repetitions || 0));
    } else {
      subjectCards = shuffleArray(subjectCards);
    }

    const timerDuration = mode === 'blitz-marathon' ? 15 : preferences.timerDuration;
    const sessionId = `practice-${code}-${Date.now()}`;
    const isMissedMode = options?.missedOnly || filter === 'wrong';

    const newSession: StudySessionState = {
      id: sessionId,
      deckId: practiceDeckId,
      deckTitle: isMissedMode
        ? `${config ? config.shortTitle : subject} (Wrong Answers)`
        : options?.limit
        ? `${config ? config.shortTitle : subject} (${options.limit} Board Questions)`
        : (config ? `${config.shortTitle} Practice` : `${subject} Practice`),
      practiceArea: subject,
      activeSort: sort,
      activeFilter: isMissedMode ? 'wrong' : filter,
      searchFilter: searchQuery || undefined,
      sparkleStyle: options?.sparkleStyle || preferences.sparkleStyle || 'clinical',
      mode,
      cardsQueue: subjectCards,
      currentIndex: 0,
      results: [],
      startTime: Date.now(),
      isCompleted: false,
      timerDurationSeconds: timerDuration,
      updatedAt: new Date().toISOString()
    };

    set((state) => ({
      activeDeckId: practiceDeckId,
      activeSession: newSession,
      resumeAvailableSession: null,
      deckCheckpoints: {
        ...state.deckCheckpoints,
        [practiceDeckId]: newSession
      },
      saveStatus: 'idle'
    }));

    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(practiceStorageKey, JSON.stringify(newSession));
        localStorage.setItem(`nutrianki_deck_session_${practiceDeckId}`, JSON.stringify(newSession));
        localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(newSession));
      } catch {}
    }

    if (get().user) {
      syncService.saveSessionCheckpoint(newSession).catch(console.warn);
    }
  },

  updateSessionFilterAndSort: ({ sort, filter, searchQuery, sparkleStyle }) => {
    const { activeSession, decks } = get();
    if (!activeSession) return;

    let sourcePool: Flashcard[] = [];
    if (activeSession.practiceArea) {
      const isNmatArea = isNmatSubjectName(activeSession.practiceArea);
      for (const d of decks) {
        if (isNmatArea !== isNmatDeck(d)) continue;
        for (const c of d.cards || []) {
          const matchesArea = isNmatArea
            ? resolveNmatCardSubject(c, d.category) === activeSession.practiceArea
            : resolveCardSubject(c, d.category) === activeSession.practiceArea;
          if (matchesArea) {
            sourcePool.push({ ...c, deckId: c.deckId || d.id });
          }
        }
      }
    } else if (activeSession.deckId.startsWith('playlist-')) {
      const playlist = get().playlists.find(p => p.id === activeSession.deckId);
      const includedDecks = decks.filter(d => playlist?.deckIds.includes(d.id));
      includedDecks.forEach(d => sourcePool.push(...(d.cards || [])));
    } else {
      const d = decks.find(dk => dk.id === activeSession.deckId);
      sourcePool = d ? [...(d.cards || [])] : [...(activeSession.cardsQueue || [])];
    }

    if (sourcePool.length === 0) sourcePool = [...(activeSession.cardsQueue || [])];

    const effectiveSearch = (searchQuery !== undefined ? searchQuery : activeSession.searchFilter || '').trim().toLowerCase();
    const effectiveFilter = filter !== undefined ? filter : activeSession.activeFilter || 'all';
    const effectiveSort = sort !== undefined ? sort : activeSession.activeSort || 'default';
    const effectiveSparkle = sparkleStyle !== undefined ? sparkleStyle : activeSession.sparkleStyle || 'clinical';

    let filteredCards = [...sourcePool];
    if (effectiveSearch) {
      filteredCards = filteredCards.filter(c =>
        (c.front || '').toLowerCase().includes(effectiveSearch) ||
        (c.back || '').toLowerCase().includes(effectiveSearch) ||
        (c.rationale || '').toLowerCase().includes(effectiveSearch) ||
        (c.tags || []).some(t => t.toLowerCase().includes(effectiveSearch))
      );
    }

    if (effectiveFilter === 'unseen') {
      const unseen = filteredCards.filter(c => !c.lastReviewedAt || (c.sm2?.repetitions || 0) === 0);
      if (unseen.length > 0) filteredCards = unseen;
    } else if (effectiveFilter === 'learning') {
      const learning = filteredCards.filter(c => (c.sm2?.repetitions || 0) > 0 && (c.sm2?.interval || 0) < 4);
      if (learning.length > 0) filteredCards = learning;
    } else if (effectiveFilter === 'developing') {
      const dev = filteredCards.filter(c => (c.sm2?.interval || 0) >= 4 && (c.sm2?.interval || 0) < 21);
      if (dev.length > 0) filteredCards = dev;
    } else if (effectiveFilter === 'mastered') {
      const mastered = filteredCards.filter(c => (c.sm2?.interval || 0) >= 21 || (c.sm2?.repetitions || 0) >= 4);
      if (mastered.length > 0) filteredCards = mastered;
    } else if (effectiveFilter === 'due') {
      const now = new Date();
      const due = filteredCards.filter(c => !c.lastReviewedAt || new Date(c.sm2?.dueDate || 0) <= now);
      if (due.length > 0) filteredCards = due;
    } else if (effectiveFilter === 'wrong') {
      const wrongCardIds = new Set<string>();
      (activeSession.results || [])
        .filter(r => !r.isCorrect || r.rating === 'again' || r.rating === 'hard')
        .forEach(r => wrongCardIds.add(r.cardId));
      const wrong = filteredCards.filter(c => wrongCardIds.has(c.id) || (c.lastReviewedAt && (c.sm2?.repetitions || 0) === 0));
      if (wrong.length > 0) filteredCards = wrong;
    }

    if (effectiveSort === 'newest') {
      filteredCards.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    } else if (effectiveSort === 'progress-asc') {
      filteredCards.sort((a, b) => (a.sm2?.repetitions || 0) - (b.sm2?.repetitions || 0));
    } else if (effectiveSort === 'progress-desc') {
      filteredCards.sort((a, b) => (b.sm2?.repetitions || 0) - (a.sm2?.repetitions || 0));
    } else if (effectiveSort === 'difficulty') {
      const diffOrder: Record<string, number> = { hard: 1, medium: 2, easy: 3 };
      filteredCards.sort((a, b) => (diffOrder[a.difficulty || 'medium'] || 2) - (diffOrder[b.difficulty || 'medium'] || 2));
    } else if (effectiveSort === 'alphabetical') {
      filteredCards.sort((a, b) => (a.front || '').localeCompare(b.front || ''));
    } else if (effectiveSort === 'most-reviewed') {
      filteredCards.sort((a, b) => (b.sm2?.repetitions || 0) - (a.sm2?.repetitions || 0));
    }

    const updatedSession: StudySessionState = {
      ...activeSession,
      cardsQueue: filteredCards.length > 0 ? filteredCards : activeSession.cardsQueue,
      currentIndex: 0,
      activeSort: effectiveSort,
      activeFilter: effectiveFilter,
      searchFilter: effectiveSearch || undefined,
      sparkleStyle: effectiveSparkle,
      updatedAt: new Date().toISOString()
    };

    set({ activeSession: updatedSession });
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(updatedSession));
        const pCode = getSubjectCodeForArea(updatedSession.practiceArea);
        if (pCode) {
          localStorage.setItem(`nutriboard_practice_session_${pCode}`, JSON.stringify(updatedSession));
        }
      } catch {}
    }
  },

  recordAnswer: async ({ rating = 'good', userAnswer = '', isCorrect, verdict, feedback, timeSpentSeconds = 5 }) => {
    const { activeSession } = get();
    if (!activeSession) return;

    const currentCard = activeSession.cardsQueue[activeSession.currentIndex];
    if (!currentCard) return;

    const targetDeckId = currentCard.deckId || activeSession.deckId;
    const newResult: CardReviewResult = {
      cardId: currentCard.id,
      userAnswer,
      isCorrect,
      rating,
      timeSpentSeconds,
      verdict,
      feedback
    };

    const nextIndex = activeSession.currentIndex + 1;
    const isCompleted = nextIndex >= activeSession.cardsQueue.length;
    const nowIso = new Date().toISOString();

    const updatedSession: StudySessionState = {
      ...activeSession,
      currentIndex: nextIndex,
      results: [...activeSession.results, newResult],
      isCompleted,
      updatedAt: nowIso
    };

    const sessionDeckId = activeSession.deckId;
    const isPracticeArea = sessionDeckId.startsWith('practice-area-') || Boolean(activeSession.practiceArea);
    const practiceCode = getSubjectCodeForArea(activeSession.practiceArea) ||
      (sessionDeckId.startsWith('practice-area-') ? sessionDeckId.replace('practice-area-', '') : null);

    // 1. Synchronous instant UI state transition (< 2ms): advance to next card immediately without waiting on IndexedDB/cloud
    if (isCompleted) {
      set((state) => {
        const nextCheckpoints = { ...state.deckCheckpoints };
        if (sessionDeckId) delete nextCheckpoints[sessionDeckId];
        if (!isPracticeArea && targetDeckId) delete nextCheckpoints[targetDeckId];
        return {
          activeSession: updatedSession,
          deckCheckpoints: nextCheckpoints,
          resumeAvailableSession: (state.resumeAvailableSession?.deckId === sessionDeckId || (!isPracticeArea && state.resumeAvailableSession?.deckId === targetDeckId)) ? null : state.resumeAvailableSession,
          saveStatus: 'saving'
        };
      });

      if (localSessionSaveTimer) {
        clearTimeout(localSessionSaveTimer);
        localSessionSaveTimer = null;
      }
      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
          if (sessionDeckId) localStorage.removeItem(`nutrianki_deck_session_${sessionDeckId}`);
          if (!isPracticeArea && targetDeckId) localStorage.removeItem(`nutrianki_deck_session_${targetDeckId}`);
          if (practiceCode) {
            localStorage.removeItem(`nutriboard_practice_session_${practiceCode}`);
            localStorage.removeItem(`nutrianki_deck_session_practice-area-${practiceCode}`);
          }
        } catch {}
      }
    } else {
      set((state) => {
        const nextCheckpoints = { ...state.deckCheckpoints };
        if (sessionDeckId) nextCheckpoints[sessionDeckId] = updatedSession;
        if (!isPracticeArea && targetDeckId && targetDeckId !== sessionDeckId) {
          nextCheckpoints[targetDeckId] = updatedSession;
        }
        return {
          activeSession: updatedSession,
          deckCheckpoints: nextCheckpoints,
          resumeAvailableSession: updatedSession,
          saveStatus: 'saving'
        };
      });

      // Debounce heavy localStorage JSON.stringify writes so clicking options/ratings stays crisp
      scheduleSessionLocalStorageSave(updatedSession, sessionDeckId, targetDeckId, isPracticeArea, practiceCode);
    }

    // 2. Apply SM-2 update via deckService (now uses in-memory cache + debounced IndexedDB flush)
    const updatedCard = await deckService.recordReview(
      targetDeckId,
      currentCard.id,
      rating,
      userAnswer,
      isCorrect,
      timeSpentSeconds,
      activeSession.mode
    );

    // Patch only the modified deck in Zustand memory instead of recomputing stats for all 87 decks
    set((state) => ({
      decks: state.decks.map((d) => {
        if (d.id !== targetDeckId && !d.cards?.some((c) => c.id === currentCard.id)) {
          return d;
        }
        const nextCards = (d.cards || []).map((c) => (c.id === currentCard.id ? updatedCard : c));
        return {
          ...d,
          cards: nextCards,
          stats: computeDeckStats(nextCards),
          updatedAt: nowIso
        };
      })
    }));

    // Cloud sync card review in background
    syncService.syncCardReview(targetDeckId, updatedCard).catch((err) =>
      console.warn('Cloud sync on recordReview:', err)
    );

    // Persist checkpoint & study log to cloud (Optimization #10: debounced checkpoint & buffered logs)
    if (isCompleted) {
      if (checkpointDebounceTimer) {
        clearTimeout(checkpointDebounceTimer);
        checkpointDebounceTimer = null;
      }
      if (updatedSession.id) {
        syncService.completeStudySession(updatedSession.id).catch(console.warn);
      }
      syncService.flushStudyLogs().catch(console.warn);
      set({ saveStatus: 'saved' });
      setTimeout(() => {
        if (get().saveStatus === 'saved') set({ saveStatus: 'idle' });
      }, 1500);
    } else {
      if (checkpointDebounceTimer) clearTimeout(checkpointDebounceTimer);
      checkpointDebounceTimer = setTimeout(() => {
        checkpointDebounceTimer = null;
        syncService.saveSessionCheckpoint(updatedSession).then(() => {
          set({ saveStatus: 'saved' });
          setTimeout(() => {
            if (get().saveStatus === 'saved') set({ saveStatus: 'idle' });
          }, 1500);
        }).catch(() => {
          set({ saveStatus: 'saved' });
        });
      }, 4000);
    }

    syncService.pushStudyLog({
      cardId: currentCard.id,
      deckId: targetDeckId,
      mode: activeSession.mode,
      rating,
      userAnswer,
      isCorrect,
      timeSpentSeconds,
      verdict,
      createdAt: new Date().toISOString()
    }).catch(console.warn);

    // If completed, trigger victory sound & update streak/daily stats
    if (isCompleted) {
      soundEffects.playVictory();
      
      const { preferences } = get();
      const todayStr = new Date().toISOString().split('T')[0];
      const isNewDay = preferences.lastStudyDate !== todayStr;
      const updatedStreak = isNewDay ? (preferences.studyStreak || 0) + 1 : preferences.studyStreak;

      const newPrefs: UserPreferences = {
        ...preferences,
        studyStreak: updatedStreak,
        lastStudyDate: todayStr
      };

      set({ preferences: newPrefs });
      if (typeof window !== 'undefined') {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(newPrefs));
      }

      await get().loadDecks();
      await get().loadAnalytics();
    }
  },


  restartCurrentSession: (missedOnly = false) => {
    const { activeSession, decks, playlists } = get();
    if (!activeSession) return;

    let sourceCards: Flashcard[] = [];
    if (activeSession.practiceArea) {
      const isNmatArea = isNmatSubjectName(activeSession.practiceArea);
      for (const d of decks) {
        if (isNmatArea !== isNmatDeck(d)) continue;
        for (const c of d.cards || []) {
          const matchesArea = isNmatArea
            ? resolveNmatCardSubject(c, d.category) === activeSession.practiceArea
            : resolveCardSubject(c, d.category) === activeSession.practiceArea;
          if (matchesArea) {
            sourceCards.push({ ...c, deckId: c.deckId || d.id });
          }
        }
      }
    } else if (activeSession.deckId.startsWith('playlist-')) {
      const playlist = playlists.find(p => p.id === activeSession.deckId);
      const includedDecks = decks.filter(d => playlist?.deckIds.includes(d.id));
      includedDecks.forEach(d => sourceCards.push(...(d.cards || [])));
    } else {
      const deck = decks.find(d => d.id === activeSession.deckId);
      sourceCards = deck ? [...deck.cards] : [];
    }

    if (sourceCards.length === 0) return;

    let newQueue = [...sourceCards];
    if (missedOnly) {
      // Evaluate each card by its most recent result in the session
      const latestResultMap = new Map<string, CardReviewResult>();
      for (const r of activeSession.results || []) {
        latestResultMap.set(r.cardId, r);
      }
      const missedCardIds = new Set<string>();
      for (const [cardId, r] of latestResultMap.entries()) {
        if (!r.isCorrect || r.rating === 'again' || r.rating === 'hard') {
          missedCardIds.add(cardId);
        }
      }
      newQueue = sourceCards.filter(c => missedCardIds.has(c.id));
      if (newQueue.length === 0) {
        newQueue = [...sourceCards];
      }
    }

    const restartedSession: StudySessionState = {
      ...activeSession,
      cardsQueue: shuffleArray(newQueue),
      currentIndex: 0,
      results: [],
      startTime: Date.now(),
      isCompleted: false,
      updatedAt: new Date().toISOString()
    };

    set({
      activeSession: restartedSession,
      saveStatus: 'idle'
    });

    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(restartedSession));
        const pCode = getSubjectCodeForArea(restartedSession.practiceArea);
        if (pCode) {
          localStorage.setItem(`nutriboard_practice_session_${pCode}`, JSON.stringify(restartedSession));
        }
      } catch {}
    }

    syncService.saveSessionCheckpoint(restartedSession).catch(console.error);
  },

  endStudySession: () => {
    const { activeSession } = get();
    if (checkpointDebounceTimer) {
      clearTimeout(checkpointDebounceTimer);
      checkpointDebounceTimer = null;
    }
    if (localSessionSaveTimer) {
      clearTimeout(localSessionSaveTimer);
      localSessionSaveTimer = null;
    }
    const isFinished = !activeSession || activeSession.isCompleted || (Boolean(activeSession.cardsQueue && activeSession.cardsQueue.length > 0 && activeSession.currentIndex >= activeSession.cardsQueue.length));

    if (!isFinished && activeSession && (activeSession.currentIndex > 0 || (activeSession.results || []).length > 0)) {
      // Save in-progress session checkpoint before closing
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(activeSession));
          localStorage.setItem(`nutrianki_deck_session_${activeSession.deckId}`, JSON.stringify(activeSession));
          const pCode = getSubjectCodeForArea(activeSession.practiceArea);
          if (pCode) {
            localStorage.setItem(`nutriboard_practice_session_${pCode}`, JSON.stringify(activeSession));
          }
        } catch {}
      }
      syncService.saveSessionCheckpoint(activeSession).catch(console.error);
      // Preserve resumeAvailableSession and deckCheckpoints so the user sees resume options
      set((state) => ({
        activeSession: null,
        resumeAvailableSession: activeSession,
        deckCheckpoints: {
          ...state.deckCheckpoints,
          [activeSession.deckId]: activeSession
        }
      }));
    } else {
      if (activeSession?.deckId) {
        get().clearDeckCheckpoint(activeSession.deckId);
      }
      if (activeSession?.practiceArea && typeof window !== 'undefined') {
        try {
          const pCode = getSubjectCodeForArea(activeSession.practiceArea);
          if (pCode) {
            localStorage.removeItem(`nutriboard_practice_session_${pCode}`);
            localStorage.removeItem(`nutrianki_deck_session_practice-area-${pCode}`);
          }
        } catch {}
      }
      if (activeSession?.id) {
        syncService.completeStudySession(activeSession.id).catch(console.warn);
      }
      set((state) => ({
        activeSession: null,
        resumeAvailableSession: (state.resumeAvailableSession?.id === activeSession?.id || state.resumeAvailableSession?.deckId === activeSession?.deckId) ? null : state.resumeAvailableSession
      }));
    }
    syncService.flushStudyLogs().catch(console.warn);
    get().loadDecks();
  }
}));
