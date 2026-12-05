'use client';

import Link from 'next/link';
import React, { useEffect, useState, useMemo, useRef, useDeferredValue, useTransition } from 'react';
import { motion } from 'framer-motion';
import { 
  Plus, 
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Settings, 
  UploadCloud, 
  Search, 
  Layers, 
  Filter, 
  TrendingUp, 
  BookOpen,
  ArrowRight,
  Play,
  Award,
  Brain,
  Clock,
  X,
  RotateCcw,
  SlidersHorizontal,
  RefreshCw
} from 'lucide-react';

import { useNutriStore } from '@/lib/store/useNutriStore';
import { Deck, StudyMode, DeckCategory, DECK_CATEGORIES, CATEGORY_CONFIG } from '@/types';
import { DeckCard } from '@/components/deck/DeckCard';
import { DeckManager } from '@/components/deck/DeckManager';
import { ImportExportModal } from '@/components/deck/ImportExportModal';
import { SettingsModal } from '@/components/ui/SettingsModal';
import { StudyHeader } from '@/components/study/StudyHeader';
import { SpacedRepetitionCard } from '@/components/study/SpacedRepetitionCard';
import { MultipleChoiceView } from '@/components/study/MultipleChoiceView';
import { IdentificationView } from '@/components/study/IdentificationView';
import { BlitzMarathonView } from '@/components/study/BlitzMarathonView';
import { LearningAnalytics } from '@/components/study/LearningAnalytics';
import { BoardReadinessView } from '@/components/study/BoardReadinessView';
import { CardFilterManager } from '@/components/filter/CardFilterManager';
import { StudySessionSummary } from '@/components/study/StudySessionSummary';
import { AuthModal } from '@/components/auth/AuthModal';
import { RndCongratulationsBanner } from '@/components/banner/RndCongratulationsBanner';
import { NMATSubject, NMAT_SUBJECT_LIST, NMAT_SUBJECT_CONFIGS, isNmatDeck } from '@/types/nmat';
import { toast } from 'sonner';



export default function NutriboardApp() {
  const {
    decks,
    isLoadingDecks,
    activeSession,
    preferences,
    user,
    syncStatus,
    saveStatus,
    resumeAvailableSession,
    resumeSession,
    dismissResumeSession,
    isAuthModalOpen,
    setIsAuthModalOpen,
    syncWithCloud,
    resetLocalAndPullFromCloud,
    loadDecks,
    startStudySession,
    startPracticeAreaSession,
    updateSessionFilterAndSort,
    recordAnswer,
    restartCurrentSession,
    endStudySession,
    createDeck,
    updateDeck,
    deleteDeck,
    resetDecks,
    addCard,
    updateCard,
    deleteCard,
    updatePreferences,
    currentTrack,
    setExamTrack,
    dismissRndBanner,
    setDismissRndBanner,
  } = useNutriStore();

  // Local UI states
  const [activeTab, setActiveTab] = useState<'decks' | 'readiness' | 'filters' | 'analytics'>('decks');
  const [visualTab, setVisualTab] = useState<'decks' | 'readiness' | 'filters' | 'analytics'>('decks');
  const [, startTabTransition] = useTransition();

  const handleTabChange = (tab: 'decks' | 'readiness' | 'filters' | 'analytics') => {
    setVisualTab(tab);
    startTabTransition(() => {
      setActiveTab(tab);
    });
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [editingDeck, setEditingDeck] = useState<Deck | null>(null);
  const [isCreatingDeck, setIsCreatingDeck] = useState(false);
  const [selectedExportDeckId, setSelectedExportDeckId] = useState<string | null>(null);
  const [isImportExportOpen, setIsImportExportOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isTimerExpired, setIsTimerExpired] = useState(false);
  const [isConfirmCBLEOpen, setIsConfirmCBLEOpen] = useState(false);
  const [cbleItemCount, setCbleItemCount] = useState<100 | 200>(100);
  const [cbleInterface, setCbleInterface] = useState<'mettl' | 'cble'>('mettl');
  const [deletingDeckId, setDeletingDeckId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Global search hotkey (/ or Ctrl+K / Cmd+K)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA'].includes(target?.tagName)) {
        if (e.key === 'Escape' && target === searchInputRef.current) {
          searchInputRef.current?.blur();
        }
        return;
      }

      if ((e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) && !activeSession) {
        e.preventDefault();
        handleTabChange('decks');
        setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 50);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeSession]);

  // Initialize on mount; sync only when user returns to tab (not polling)
  useEffect(() => {
    const store = useNutriStore.getState();
    store.loadDecks().catch(() => {});
    store.initPreferences();
    store.initAuth().catch(() => {});

    // Optimization #8: Replace 30-second polling with visibility-based sync.
    // Only sync when user returns to the tab after being away 10+ seconds.
    let lastVisibleAt = Date.now();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastVisibleAt = Date.now();
      } else if (document.visibilityState === 'visible') {
        const awaySeconds = (Date.now() - lastVisibleAt) / 1000;
        if (awaySeconds >= 120) {
          useNutriStore.getState().syncWithCloud().catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // Apply theme to document on preference change
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', preferences.theme);
      if (preferences.theme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    }
  }, [preferences.theme]);

  // Deck sorting options
  type DeckSortOption = 'newest-deck' | 'newest-card' | 'recently-updated' | 'title-asc' | 'cards-desc';
  const [deckSort, setDeckSort] = useState<DeckSortOption>('newest-deck');
  const [deckPage, setDeckPage] = useState<number>(1);
  const [deckPageSize, setDeckPageSize] = useState<number>(12);

  // Filter decks by the selected search and category, strictly isolated by exam track (NDLE vs NMAT).
  const filteredDecks = useMemo(() => {
    const q = (deferredSearchQuery || '').trim().toLowerCase();
    const isNmatTrack = currentTrack === 'NMAT';

    return decks.filter((deck) => {
      // 1. Strict Exam Track separation: NDLE vs NMAT
      const isDeckNmat = deck.track === 'NMAT' || (Array.isArray(deck.tags) && deck.tags.includes('track:nmat'));
      if (isNmatTrack && !isDeckNmat) return false;
      if (!isNmatTrack && isDeckNmat) return false;

      const title = (deck.title || '').toLowerCase();
      const desc = (deck.description || '').toLowerCase();
      const tags = Array.isArray(deck.tags) ? deck.tags : [];
      const matchesSearch =
        !q ||
        title.includes(q) ||
        desc.includes(q) ||
        tags.some((t) => typeof t === 'string' && t.toLowerCase().includes(q));

      const matchesCategory =
        selectedCategory === 'All' || deck.category === selectedCategory;

      return matchesSearch && matchesCategory;
    });
  }, [decks, deferredSearchQuery, selectedCategory, currentTrack]);

  // Reset page to 1 whenever search query, category, track, sorting, or page size changes
  useEffect(() => {
    setDeckPage(1);
  }, [deferredSearchQuery, selectedCategory, deckSort, deckPageSize, currentTrack]);

  // Reset selected category to 'All' when toggling between NDLE and NMAT
  useEffect(() => {
    setSelectedCategory('All');
  }, [currentTrack]);

  // Sort filtered decks
  const sortedDecks = useMemo(() => {
    const list = [...filteredDecks];

    if (deckSort === 'newest-deck') {
      list.sort((a, b) => {
        const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        if (timeB !== timeA) return timeB - timeA;
        return (b.id || '').localeCompare(a.id || '');
      });
    } else if (deckSort === 'newest-card') {
      const getNewestCardTime = (d: Deck) => {
        if (!d.cards || d.cards.length === 0) return 0;
        let maxTime = 0;
        for (const card of d.cards) {
          const t = card.createdAt ? new Date(card.createdAt).getTime() : 0;
          if (t > maxTime) maxTime = t;
        }
        return maxTime;
      };
      list.sort((a, b) => {
        const maxA = getNewestCardTime(a);
        const maxB = getNewestCardTime(b);
        if (maxB !== maxA) return maxB - maxA;
        const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return timeB - timeA;
      });
    } else if (deckSort === 'recently-updated') {
      list.sort((a, b) => {
        const timeA = a.updatedAt ? new Date(a.updatedAt).getTime() : (a.createdAt ? new Date(a.createdAt).getTime() : 0);
        const timeB = b.updatedAt ? new Date(b.updatedAt).getTime() : (b.createdAt ? new Date(b.createdAt).getTime() : 0);
        return timeB - timeA;
      });
    } else if (deckSort === 'title-asc') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    } else if (deckSort === 'cards-desc') {
      list.sort((a, b) => (b.cards?.length || 0) - (a.cards?.length || 0));
    }

    return list;
  }, [filteredDecks, deckSort]);

  // Pagination calculations
  const totalDeckPages = useMemo(() => {
    if (deckPageSize <= 0) return 1;
    return Math.max(1, Math.ceil(sortedDecks.length / deckPageSize));
  }, [sortedDecks.length, deckPageSize]);

  const safeDeckPage = useMemo(() => {
    return Math.min(Math.max(1, deckPage), totalDeckPages);
  }, [deckPage, totalDeckPages]);

  const paginatedDecks = useMemo(() => {
    if (deckPageSize <= 0) return sortedDecks;
    const startIndex = (safeDeckPage - 1) * deckPageSize;
    return sortedDecks.slice(startIndex, startIndex + deckPageSize);
  }, [sortedDecks, safeDeckPage, deckPageSize]);

  // Canonical categories list (strictly isolated by active exam track: NDLE vs NMAT)
  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    if (currentTrack === 'NMAT') {
      const ndleSet = new Set<string>(DECK_CATEGORIES);
      NMAT_SUBJECT_LIST.forEach((cat) => set.add(cat));
      decks
        .filter((d) => isNmatDeck(d))
        .forEach((deck) => {
          if (deck.category && !ndleSet.has(deck.category)) {
            set.add(deck.category);
          }
        });
    } else {
      const nmatSet = new Set<string>(NMAT_SUBJECT_LIST);
      DECK_CATEGORIES.forEach((cat) => set.add(cat));
      decks
        .filter((d) => !isNmatDeck(d))
        .forEach((deck) => {
          if (deck.category && !nmatSet.has(deck.category)) {
            set.add(deck.category);
          }
        });
    }
    return Array.from(set);
  }, [decks, currentTrack]);

  const ndleDeckCount = useMemo(
    () => decks.filter((d) => !isNmatDeck(d)).length,
    [decks]
  );
  const nmatDeckCount = useMemo(
    () => decks.filter((d) => isNmatDeck(d)).length,
    [decks]
  );

  // Quick move deck into category handler (for DeckCard menu)
  const handleUpdateDeckCategory = async (deckId: string, newCategory: DeckCategory | string) => {
    const targetDeck = decks.find((d) => d.id === deckId);
    if (!targetDeck || targetDeck.category === newCategory) return;

    try {
      const isNmat = currentTrack === 'NMAT' || isNmatDeck(targetDeck);
      const nmatCfg = isNmat ? NMAT_SUBJECT_CONFIGS[newCategory as NMATSubject] : undefined;
      const ndleCfg = !isNmat ? CATEGORY_CONFIG[newCategory as DeckCategory] : undefined;
      await updateDeck(deckId, {
        category: newCategory,
        color: nmatCfg?.color || ndleCfg?.color || targetDeck.color,
        icon: nmatCfg?.icon || ndleCfg?.icon || targetDeck.icon,
      });
      toast.success(`Moved "${targetDeck.title}" to ${newCategory}`);
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'Could not update category';
      toast.error(errorMsg);
    }
  };

  // Overview metrics (strictly scoped to the currently active exam track)
  const activeTrackDecks = useMemo(() => {
    const isNmatTrack = currentTrack === 'NMAT';
    return decks.filter((d) => {
      const isDeckNmat = d.track === 'NMAT' || (Array.isArray(d.tags) && d.tags.includes('track:nmat'));
      return isNmatTrack ? isDeckNmat : !isDeckNmat;
    });
  }, [decks, currentTrack]);

  const totalCardsCount = useMemo(() => {
    return activeTrackDecks.reduce((acc, deck) => acc + (deck.cards?.length || 0), 0);
  }, [activeTrackDecks]);

  const totalDueToday = useMemo(() => {
    return activeTrackDecks.reduce((acc, deck) => acc + (deck.stats?.dueToday || 0), 0);
  }, [activeTrackDecks]);

  const totalMastered = useMemo(() => {
    return activeTrackDecks.reduce((acc, deck) => acc + (deck.stats?.masteredCards || 0), 0);
  }, [activeTrackDecks]);

  // Handlers
  const handleStartStudy = (deckId: string, mode: StudyMode, resume = false) => {
    try {
      setIsTimerExpired(false);
      startStudySession(deckId, mode, false, {
        resume,
        startFresh: !resume
      });
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'Could not start study session';
      toast.error(errorMsg);
    }
  };


  const handleTimerExpire = () => {
    setIsTimerExpired(true);
  };

  const handleDeleteDeck = async (deckId: string) => {
    if (deletingDeckId) return;
    if (window.confirm('Are you sure you want to delete this deck? This action cannot be undone.')) {
      setDeletingDeckId(deckId);
      try {
        await deleteDeck(deckId);
        toast.success('Deck deleted successfully');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to delete deck';
        toast.error(msg);
      } finally {
        setDeletingDeckId(null);
      }
    }
  };

  const handleExportDeck = (deckId: string) => {
    setSelectedExportDeckId(deckId);
    setIsImportExportOpen(true);
  };

  const handleNavigateToDeck = () => {
    handleTabChange('decks');
    setSelectedCategory('All');
    setSearchQuery('');
    setEditingDeck(null);
    setIsCreatingDeck(false);
    setIsImportExportOpen(false);
    setIsSettingsOpen(false);
    setIsAuthModalOpen(false);
    setIsConfirmCBLEOpen(false);
    if (activeSession) {
      endStudySession();
    }
  };

  // --------------------------------------------------------------------------
  // ACTIVE STUDY SESSION VIEW
  // --------------------------------------------------------------------------
  if (activeSession) {
    const queue = Array.isArray(activeSession.cardsQueue) ? activeSession.cardsQueue : [];
    const isCompleted = activeSession.isCompleted || (queue.length > 0 && activeSession.currentIndex >= queue.length);
    const currentCard = queue[activeSession.currentIndex];

    return (
      <main className="min-h-screen bg-[var(--bg-main)] px-4 py-6 sm:py-10 flex flex-col justify-between">
        <div className="w-full max-w-4xl mx-auto space-y-4">
          {/* Header */}
          <StudyHeader
            deckTitle={activeSession.deckTitle || 'Study Session'}
            mode={activeSession.mode || 'spaced-repetition'}
            currentIndex={activeSession.currentIndex || 0}
            totalCards={queue.length}
            timerDuration={activeSession.timerDurationSeconds || 0}
            soundEnabled={preferences.soundEnabled}
            saveStatus={saveStatus}
            practiceArea={activeSession.practiceArea}
            currentCard={currentCard}
            activeSort={activeSession.activeSort}
            activeFilter={activeSession.activeFilter}
            sparkleStyle={activeSession.sparkleStyle || preferences.sparkleStyle}
            missedCount={(activeSession.results || []).filter(r => !r.isCorrect || r.rating === 'again' || r.rating === 'hard').length}
            onReviewMissed={() => restartCurrentSession(true)}
            onToggleSound={() =>
              updatePreferences({ soundEnabled: !preferences.soundEnabled })
            }
            onExit={endStudySession}
            onNutriboardClick={handleNavigateToDeck}
            onTimerExpire={handleTimerExpire}
            onFilterChange={(filter) => updateSessionFilterAndSort({ filter })}
            onSortChange={(sort) => updateSessionFilterAndSort({ sort })}
            onSparkleChange={(sparkleStyle) => {
              updatePreferences({ sparkleStyle });
              updateSessionFilterAndSort({ sparkleStyle });
            }}
            isPaused={isCompleted}
          />

          {/* Body: Summary or Card View (snappy transition without 500ms mode="wait" lag) */}
          {isCompleted || !currentCard ? (
            <StudySessionSummary
              key="summary"
              deckTitle={activeSession.deckTitle || 'Study Session'}
              results={activeSession.results || []}
              startTime={activeSession.startTime || 0}
              streak={preferences.studyStreak || 1}
              onRestart={(missedOnly) => restartCurrentSession(missedOnly)}
              onReturnHome={endStudySession}
            />
          ) : (
            <motion.div
              key={currentCard.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.1 }}
            >
                {activeSession.mode === 'spaced-repetition' && (
                  <SpacedRepetitionCard
                    card={currentCard}
                    onRate={(rating) => recordAnswer({ rating, isCorrect: rating === 'good' || rating === 'easy' })}
                    isExpired={isTimerExpired}
                  />
                )}

                {activeSession.mode === 'blitz-marathon' && (
                  <BlitzMarathonView
                    card={currentCard}
                    currentIndex={activeSession.currentIndex}
                    totalCards={activeSession.cardsQueue.length}
                    onAnswer={(res) =>
                      recordAnswer({
                        rating: res.rating,
                        isCorrect: res.isCorrect,
                        userAnswer: res.selectedOption,
                        timeSpentSeconds: res.timeSpentSeconds
                      })
                    }
                  />
                )}

                {activeSession.mode === 'multiple-choice' && (
                  <MultipleChoiceView
                    card={currentCard}
                    onAnswer={(res) =>
                      recordAnswer({
                        rating: res.rating,
                        isCorrect: res.isCorrect,
                        userAnswer: res.selectedOption
                      })
                    }
                    isExpired={isTimerExpired}
                  />
                )}

                {activeSession.mode === 'identification' && (
                  <IdentificationView
                    card={currentCard}
                    onAnswer={(res) =>
                      recordAnswer({
                        rating: res.rating,
                        isCorrect: res.isCorrect,
                        userAnswer: res.userAnswer,
                        verdict: res.verdict,
                        feedback: res.feedback
                      })
                    }
                    isExpired={isTimerExpired}
                  />
                )}
              </motion.div>
            )}
        </div>


      </main>
    );
  }


  // --------------------------------------------------------------------------
  // MAIN DASHBOARD VIEW
  // --------------------------------------------------------------------------
  return (
    <main className="min-h-screen bg-[var(--bg-main)] text-[var(--text-main)] transition-colors duration-300 pb-16 overflow-x-hidden">
      {/* TOP NAVIGATION BAR */}
      <header className="sticky top-0 z-30 bg-[var(--bg-surface)]/95 backdrop-blur-md border-b border-[var(--border-color)]">
        <div className="max-w-6xl mx-auto px-3.5 sm:px-6 py-3 sm:py-3.5 flex items-center justify-between gap-2 sm:gap-4">
          {/* Logo & App Title - Clicking returns to Deck page */}
          <button
            onClick={handleNavigateToDeck}
            className="flex flex-col justify-center flex-shrink-0 text-left group cursor-pointer focus:outline-none transition-transform active:scale-98"
            title="Return to Deck page"
            aria-label="Return to Deck page"
          >
            <h1 className="font-extrabold text-xl tracking-tight text-[var(--text-main)] group-hover:text-[var(--primary)] transition-colors leading-none">
              Nutriboard
            </h1>
            <p className="text-[11px] font-medium text-[var(--text-muted)] mt-1 hidden xs:block group-hover:text-[var(--text-subtle)] transition-colors">
              Board Examination & Dietetics Reviewer
            </p>
          </button>

          {/* Center: Exam Track Mode Switcher (NDLE vs NMAT) */}
          <div suppressHydrationWarning className="flex items-center gap-1.5">
            <div suppressHydrationWarning className="inline-flex rounded-xl bg-[var(--bg-surface-subtle)] p-0.5 sm:p-1 border border-[var(--border-color)] shadow-xs">
              <button
                type="button"
                suppressHydrationWarning
                onClick={() => setExamTrack('NDLE')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                  (mounted ? currentTrack : 'NDLE') === 'NDLE'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
                title="NDLE Nutritionist-Dietitian Licensure Examination Mode"
              >
                <span>🥗 NDLE</span>
                <span className="text-[10px] opacity-80 font-normal hidden sm:inline">({mounted ? ndleDeckCount : 0})</span>
              </button>
              <button
                type="button"
                suppressHydrationWarning
                onClick={() => setExamTrack('NMAT')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                  (mounted ? currentTrack : 'NDLE') === 'NMAT'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
                title="NMAT National Medical Admission Test Mode"
              >
                <span>🩺 NMAT</span>
                <span className="text-[10px] opacity-80 font-normal hidden sm:inline">({mounted ? nmatDeckCount : 0})</span>
              </button>
            </div>

            {mounted && dismissRndBanner && (
              <button
                type="button"
                onClick={() => setDismissRndBanner(false)}
                className="hidden md:inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-amber-600 dark:text-amber-400 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/20 cursor-pointer"
                title="View RND Congratulations Banner"
              >
                <span>🎓 RND Milestone</span>
              </button>
            )}
          </div>

          {/* Right Action Icons & Buttons */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            {/* One-Click Direct Cloud Sync with Live Loading State */}
            <button
              onClick={async () => {
                if (syncStatus === 'syncing') return;
                try {
                  await syncWithCloud();
                  const currentDecks = useNutriStore.getState().decks;
                  const totalCards = currentDecks.reduce((sum, d) => sum + (d.cards?.length || 0), 0);
                  toast.success(`Synchronized with cloud! (${currentDecks.length} decks, ${totalCards} cards)`);
                } catch {
                  toast.error('Sync failed. Please check network connection.');
                }
              }}
              disabled={syncStatus === 'syncing'}
              aria-label="Synchronize with shared cloud"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--border-color)] text-xs font-medium text-[var(--text-muted)] transition-all cursor-pointer shadow-xs active:scale-95 disabled:opacity-60"
              title="Click to synchronize instantly with shared cloud"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 flex-shrink-0 transition-all ${
                  syncStatus === 'syncing'
                    ? 'animate-spin text-amber-500'
                    : syncStatus === 'error'
                    ? 'text-rose-500'
                    : 'text-emerald-500'
                }`}
              />
              <span className="text-[11px] font-semibold text-[var(--text-subtle)] hidden sm:inline">
                {syncStatus === 'syncing'
                  ? 'Syncing with Cloud...'
                  : syncStatus === 'error'
                  ? 'Sync error (retry)'
                  : 'Sync with Cloud'}
              </span>
            </button>

            {/* Import / Export Tool */}
            <button
              onClick={() => setIsImportExportOpen(true)}
              aria-label="Open import or export flashcard tool"
              className="p-2 sm:px-3 sm:py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-main)] text-xs font-medium transition-all flex items-center gap-1.5 active:scale-95 shadow-xs cursor-pointer"
              title="Import / Export Cards"
            >
              <UploadCloud className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-[var(--text-muted)]" />
              <span className="hidden md:inline">Import/Export</span>
            </button>

            {/* Settings Modal */}
            <button
              onClick={() => setIsSettingsOpen(true)}
              aria-label="Open preferences and themes settings"
              className="px-2.5 py-1.5 sm:px-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-main)] text-xs font-medium transition-all flex items-center gap-1.5 active:scale-95 shadow-xs cursor-pointer"
              title="Settings & Themes"
            >
              <Settings className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <span className="hidden md:inline">Settings</span>
            </button>

            {/* Create Deck Button */}
            <button
              onClick={() => {
                setEditingDeck(null);
                setIsCreatingDeck(true);
              }}
              aria-label="Create new reviewer flashcard deck"
              className="px-3 sm:px-3.5 py-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-semibold shadow-xs transition-all flex items-center gap-1.5 active:scale-95 flex-shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">New Deck</span>
              <span className="sm:hidden">Deck</span>
            </button>
          </div>
        </div>
      </header>

      {/* MAIN CONTAINER */}
      <div className="max-w-6xl mx-auto px-3.5 sm:px-6 pt-4 sm:pt-6 space-y-4 sm:space-y-5">
        {/* RND REGISTRATION CONGRATULATIONS & NMAT SWITCHER BANNER */}
        <RndCongratulationsBanner />

        {/* RESUME IN-PROGRESS STUDY CHECKPOINT BANNER (strictly filtered by matching exam track) */}
        {resumeAvailableSession &&
          !activeSession &&
          !resumeAvailableSession.isCompleted &&
          resumeAvailableSession.cardsQueue &&
          resumeAvailableSession.cardsQueue.length > 0 &&
          resumeAvailableSession.currentIndex < resumeAvailableSession.cardsQueue.length &&
          (() => {
            const sessionDeck = decks.find((d) => d.id === resumeAvailableSession.deckId);
            const isSessionNmat = sessionDeck?.track === 'NMAT' || (Array.isArray(sessionDeck?.tags) && sessionDeck.tags.includes('track:nmat'));
            const isNmatTrack = currentTrack === 'NMAT';
            return isSessionNmat === isNmatTrack;
          })() && (
          <div className="p-2.5 sm:p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 shadow-[var(--card-shadow)]">
            <div className="flex items-center justify-between sm:justify-start gap-2.5 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center font-bold flex-shrink-0">
                  <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 ml-0.5 fill-current" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-[var(--primary)] whitespace-nowrap">
                      Active Session Saved
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--primary-light)] text-[var(--primary)] font-semibold whitespace-nowrap">
                      Card {resumeAvailableSession.currentIndex + 1} of {resumeAvailableSession.cardsQueue.length}
                    </span>
                  </div>
                  <p className="text-[11px] sm:text-xs font-semibold text-[var(--text-main)] truncate mt-0.5">
                    {resumeAvailableSession.deckTitle}{' '}
                    <span className="text-[var(--text-subtle)] font-normal">
                      · {resumeAvailableSession.mode.replace('-', ' ')}
                    </span>
                  </p>
                </div>
              </div>

              {/* Mobile-only compact discard button */}
              <button
                type="button"
                onClick={() => dismissResumeSession()}
                className="sm:hidden p-1.5 text-[var(--text-muted)] hover:text-rose-500 rounded-lg hover:bg-[var(--bg-surface-subtle)] transition-colors flex-shrink-0 cursor-pointer"
                title="Discard saved session"
                aria-label="Discard saved session"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto justify-end flex-nowrap">
              {/* Desktop discard button */}
              <button
                type="button"
                onClick={() => dismissResumeSession()}
                className="hidden sm:inline-flex px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-main)] rounded-lg hover:bg-[var(--bg-surface-subtle)] transition-all cursor-pointer"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => {
                  const dId = resumeAvailableSession.deckId;
                  const m = resumeAvailableSession.mode;
                  dismissResumeSession(dId);
                  handleStartStudy(dId, m, false);
                }}
                className="flex-1 sm:flex-initial justify-center px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-main)] border border-[var(--border-color)] rounded-lg hover:bg-[var(--bg-surface-subtle)] transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span className="sm:hidden">Restart</span>
                <span className="hidden sm:inline">Start from Start</span>
              </button>
              <button
                type="button"
                onClick={() => resumeSession()}
                className="flex-1 sm:flex-initial justify-center px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs font-semibold bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)] rounded-lg shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 whitespace-nowrap"
              >
                <Play className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current" />
                <span className="sm:hidden">Resume ({resumeAvailableSession.currentIndex + 1})</span>
                <span className="hidden sm:inline">Resume at Card {resumeAvailableSession.currentIndex + 1}</span>
                <ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5 ml-0.5" />
              </button>
            </div>
          </div>
        )}

        {/* VIEW TABS & SEARCH BAR */}
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            {/* View Switcher Tabs */}
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] shadow-xs overflow-x-auto scrollbar-none">
              <button
                onClick={() => handleTabChange('decks')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  visualTab === 'decks'
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Decks ({filteredDecks.length})</span>
              </button>

              <button
                onClick={() => handleTabChange('readiness')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  visualTab === 'readiness'
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                <Award className="w-3.5 h-3.5" />
                <span>{currentTrack === 'NMAT' ? 'NMAT Readiness' : 'Board Readiness'}</span>
              </button>

              <button
                onClick={() => handleTabChange('filters')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  visualTab === 'filters'
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Filter & Sort</span>
              </button>

              <button
                onClick={() => handleTabChange('analytics')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  visualTab === 'analytics'
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Analytics & Graphs</span>
              </button>
            </div>

            {/* Search Input (when in decks) */}
            {activeTab === 'decks' && (
              <div className="relative flex-1 max-w-md">
                <Search className="w-3.5 h-3.5 text-[var(--text-subtle)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search flashcards or decks"
                  placeholder="Search cards, formulas, diets, tags... (Press /)"
                  className="w-full pl-9 pr-14 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] focus:border-[var(--primary)] outline-none text-xs font-medium text-[var(--text-main)] placeholder:text-[var(--text-subtle)] shadow-xs transition-colors"
                />
                {!searchQuery && (
                  <span className="hidden sm:inline-flex items-center absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-subtle)] pointer-events-none">
                    /
                  </span>
                )}
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search input"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--text-subtle)] hover:text-[var(--text-main)] cursor-pointer"
                  >
                    ×
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Category Filter Pills (when Decks tab is active) */}
          {activeTab === 'decks' && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              <span className="text-xs font-medium text-[var(--text-subtle)] flex items-center gap-1 pl-1 flex-shrink-0">
                <Filter className="w-3 h-3" />
              </span>
              {categories.map((cat) => {
                const isSelected = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-all flex-shrink-0 cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--primary)] text-white shadow-xs'
                        : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-color)] hover:bg-[var(--bg-surface-subtle)]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* TAB CONTENT: DECKS TAB */}
        {activeTab === 'decks' && (
          <div className="space-y-4 sm:space-y-5">
            {/* MOCK BOARD EXAMINATION ACCESS CARD (Supports NDLE PRC-CBLE and CEM-METTL NMAT) */}
            <div className={`relative overflow-hidden rounded-xl border p-4 sm:p-5 text-white shadow-md transition-all ${
              currentTrack === 'NMAT'
                ? 'border-[#091E42] bg-gradient-to-r from-[#091E42] via-[#0b2b63] to-[#091E42]'
                : 'border-slate-700 bg-[#263238]'
            }`}>
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                      currentTrack === 'NMAT'
                        ? 'bg-sky-500/20 text-sky-300 border-sky-500/30'
                        : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                    }`}>
                      Official Simulation
                    </span>
                    <span className="text-[11px] text-slate-300 font-semibold uppercase tracking-wide">
                      {currentTrack === 'NMAT' ? 'CEM Mettl Assessment Interface' : 'CEM & PRC CBLE Interface'}
                    </span>
                  </div>
                  <h2 className="text-base sm:text-lg font-bold tracking-tight text-white">
                    {currentTrack === 'NMAT'
                      ? 'NMAT Computer-Based Assessment Simulation'
                      : 'NDLE PRC Computer-Based Licensure Examination'}
                  </h2>
                  <p className="text-xs text-slate-300 max-w-xl leading-relaxed">
                    {currentTrack === 'NMAT'
                      ? 'Experience the official CEM Online Assessment interface to build familiarity with the examination system.'
                      : 'Take the full timed mock board exam with digital countdown timer, scratchpad, on-screen calculator, question roadmap, and authentic CEM / PRC assessment interface.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsConfirmCBLEOpen(true)}
                  className={`shrink-0 rounded-lg px-4 py-2 sm:px-5 sm:py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm transition-all flex items-center gap-2 active:scale-95 cursor-pointer ${
                    currentTrack === 'NMAT'
                      ? 'bg-[#0070ba] hover:bg-[#095594]'
                      : 'bg-[#00a2d9] hover:bg-[#0284c7]'
                  }`}
                >
                  <span>{currentTrack === 'NMAT' ? 'Launch NMAT Exam (CEM UI)' : 'Launch Mock Board Exam'}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* HERO SECTION: Review Metrics */}
            <div className="w-full p-4 sm:p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-subtle)] uppercase tracking-wider mb-2">
                <span className="flex items-center gap-1.5 font-bold text-[var(--text-main)]">
                  <BookOpen className="w-3.5 h-3.5 text-[var(--primary)]" />
                  {currentTrack === 'NMAT' ? 'NMAT Review Overview' : 'NDLE Review Overview'}
                </span>
                <span className="text-[11px] font-medium text-[var(--text-muted)] lowercase first-letter:uppercase">
                  {currentTrack === 'NMAT' ? 'NMAT Daily Target' : 'NDLE Daily Target'}: {Math.min(totalMastered, preferences.dailyGoal)} / {preferences.dailyGoal} cards
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center py-2">
                <div>
                  <span className="text-xl sm:text-2xl font-bold text-[var(--text-main)] block">
                    {totalCardsCount}
                  </span>
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Total Cards
                  </span>
                </div>
                <div className="border-x border-[var(--border-subtle)]">
                  <span className="text-xl sm:text-2xl font-bold text-amber-600 dark:text-amber-400 block">
                    {totalDueToday}
                  </span>
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Due Today
                  </span>
                </div>
                <div>
                  <span className="text-xl sm:text-2xl font-bold text-teal-600 dark:text-teal-400 block">
                    {totalMastered}
                  </span>
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Mastered
                  </span>
                </div>
              </div>

              {/* Daily Target Progress Bar */}
              <div className="pt-2 mt-1 border-t border-[var(--border-subtle)]">
                <div className="w-full h-1.5 bg-[var(--bg-surface-subtle)] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[var(--primary)] rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.round((totalMastered / Math.max(1, preferences.dailyGoal)) * 100))}%` }}
                  />
                </div>
              </div>
            </div>
          <div>
            {isLoadingDecks ? (
              <div className="py-20 text-center space-y-3">
                <div className="w-10 h-10 mx-auto rounded-xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center">
                  <BookOpen className="w-5 h-5 animate-pulse" />
                </div>
                <p className="text-xs font-semibold text-[var(--text-muted)]">
                  {currentTrack === 'NMAT' ? 'Loading NMAT review decks...' : 'Loading clinical review decks...'}
                </p>
              </div>
            ) : sortedDecks.length > 0 ? (
              <div className="space-y-4">
                {/* Decks Filter & Sort Toolbar */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-2.5 sm:px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)]">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-muted)]">
                    <span>
                      Showing <span className="font-bold text-[var(--text-main)]">{deckPageSize <= 0 ? 1 : (safeDeckPage - 1) * deckPageSize + 1}–{deckPageSize <= 0 ? sortedDecks.length : Math.min(safeDeckPage * deckPageSize, sortedDecks.length)}</span> of{' '}
                      <span className="font-bold text-[var(--text-main)]">{sortedDecks.length}</span> decks
                    </span>
                    {selectedCategory !== 'All' && (
                      <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--primary)]/10 text-[var(--primary)] border border-[var(--primary)]/20">
                        {selectedCategory}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
                    {/* Sort Selector Dropdown */}
                    <div className="relative flex-1 sm:flex-initial">
                      <select
                        value={deckSort}
                        onChange={(e) => setDeckSort(e.target.value as DeckSortOption)}
                        aria-label="Sort decks"
                        className="w-full sm:w-auto pl-7 pr-7 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-main)] outline-none cursor-pointer focus:border-[var(--primary)] appearance-none shadow-2xs"
                      >
                        <option value="newest-deck">Newest Added Deck</option>
                        <option value="newest-card">Newest Added Card</option>
                        <option value="recently-updated">Recently Updated</option>
                        <option value="title-asc">Alphabetical (A–Z)</option>
                        <option value="cards-desc">Most Flashcards</option>
                      </select>
                      <ArrowUpDown className="w-3 h-3 text-[var(--primary)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <span className="text-[10px] text-[var(--text-subtle)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">▼</span>
                    </div>

                    {/* Page Size Selector */}
                    <div className="relative">
                      <select
                        value={deckPageSize}
                        onChange={(e) => setDeckPageSize(Number(e.target.value))}
                        aria-label="Decks per page"
                        className="pl-2.5 pr-6 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-main)] outline-none cursor-pointer focus:border-[var(--primary)] appearance-none shadow-2xs"
                      >
                        <option value={12}>12 / page</option>
                        <option value={24}>24 / page</option>
                        <option value={48}>48 / page</option>
                        <option value={0}>All decks</option>
                      </select>
                      <span className="text-[10px] text-[var(--text-subtle)] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">▼</span>
                    </div>
                  </div>
                </div>

                {/* Paginated Decks Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {paginatedDecks.map((deck) => (
                    <DeckCard
                      key={deck.id}
                      deck={deck}
                      isDeleting={deletingDeckId === deck.id}
                      onStudy={handleStartStudy}
                      onEdit={(d) => {
                        setEditingDeck(d);
                        setIsCreatingDeck(true);
                      }}
                      onDelete={handleDeleteDeck}
                      onExport={handleExportDeck}
                      onUpdateCategory={handleUpdateDeckCategory}
                    />
                  ))}
                </div>

                {/* Deck Pagination Navigation */}
                {totalDeckPages > 1 && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 pb-2 border-t border-[var(--border-subtle)]">
                    <div className="text-xs font-medium text-[var(--text-muted)] order-2 sm:order-1">
                      Page <span className="font-bold text-[var(--text-main)]">{safeDeckPage}</span> of{' '}
                      <span className="font-bold text-[var(--text-main)]">{totalDeckPages}</span>
                    </div>

                    <div className="flex items-center gap-1.5 order-1 sm:order-2">
                      <button
                        type="button"
                        onClick={() => setDeckPage((prev) => Math.max(1, prev - 1))}
                        disabled={safeDeckPage <= 1}
                        aria-label="Previous page"
                        className="p-1.5 rounded-lg border border-[var(--border-color)] text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>

                      {/* Dynamic Page Buttons */}
                      {(() => {
                        const pages: (number | string)[] = [];
                        if (totalDeckPages <= 7) {
                          for (let i = 1; i <= totalDeckPages; i++) pages.push(i);
                        } else {
                          pages.push(1);
                          if (safeDeckPage > 3) pages.push('...');
                          const start = Math.max(2, safeDeckPage - 1);
                          const end = Math.min(totalDeckPages - 1, safeDeckPage + 1);
                          for (let i = start; i <= end; i++) pages.push(i);
                          if (safeDeckPage < totalDeckPages - 2) pages.push('...');
                          pages.push(totalDeckPages);
                        }

                        return pages.map((p, idx) => {
                          if (typeof p === 'string') {
                            return (
                              <span key={`dots-${idx}`} className="px-2 py-1 text-xs text-[var(--text-subtle)] font-bold">
                                …
                              </span>
                            );
                          }
                          const isActive = p === safeDeckPage;
                          return (
                            <button
                              key={`page-${p}`}
                              type="button"
                              onClick={() => setDeckPage(p)}
                              className={`min-w-[32px] h-8 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                isActive
                                  ? 'bg-[var(--primary)] text-white shadow-xs'
                                  : 'border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)]'
                              }`}
                            >
                              {p}
                            </button>
                          );
                        });
                      })()}

                      <button
                        type="button"
                        onClick={() => setDeckPage((prev) => Math.min(totalDeckPages, prev + 1))}
                        disabled={safeDeckPage >= totalDeckPages}
                        aria-label="Next page"
                        className="p-1.5 rounded-lg border border-[var(--border-color)] text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-12 text-center rounded-2xl bg-[var(--bg-surface)] border border-dashed border-[var(--border-color)] space-y-3.5">
                <div className="w-12 h-12 mx-auto rounded-xl bg-[var(--bg-surface-subtle)] text-[var(--text-subtle)] flex items-center justify-center">
                  <Layers className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-[var(--text-main)]">
                    {currentTrack === 'NMAT' && !searchQuery && selectedCategory === 'All'
                      ? 'Welcome to NMAT Preparation Mode 🩺'
                      : 'No flashcard decks found'}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
                    {searchQuery
                      ? `No decks matched "${searchQuery}". Try a different keyword or reset filters.`
                      : selectedCategory !== 'All'
                      ? `No decks found in ${selectedCategory}.`
                      : currentTrack === 'NMAT'
                      ? 'Create or import your NMAT decks for Verbal, Inductive Reasoning, Quantitative, Perceptual Acuity, Biology, Physics, Social Science, and Chemistry.'
                      : 'Get started by creating your first deck or restoring preloaded sample decks.'}
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2.5 pt-2">
                  {searchQuery || selectedCategory !== 'All' ? (
                    <button
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedCategory('All');
                      }}
                      className="px-3.5 py-1.5 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer"
                    >
                      Clear Filters
                    </button>
                  ) : null}
                  <button
                    onClick={() => {
                      setEditingDeck(null);
                      setIsCreatingDeck(true);
                    }}
                    className="px-4 py-1.5 rounded-xl bg-[var(--primary)] text-white text-xs font-semibold shadow-xs hover:bg-[var(--primary-hover)] cursor-pointer"
                  >
                    + {currentTrack === 'NMAT' ? 'Create NMAT Deck' : 'Create New Deck'}
                  </button>
                  {currentTrack === 'NMAT' && !searchQuery && (
                    <button
                      onClick={() => setIsImportExportOpen(true)}
                      className="px-4 py-1.5 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer flex items-center gap-1.5"
                    >
                      <UploadCloud className="w-3.5 h-3.5" />
                      <span>Import NMAT Flashcards</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}



        {/* TAB CONTENT: FILTER & SORT MANAGEMENT TAB */}
        {activeTab === 'filters' && (
          <div>
            <CardFilterManager />
          </div>
        )}

        {/* TAB CONTENT: ANALYTICS TAB */}
        {activeTab === 'analytics' && (
          <div>
            <LearningAnalytics />
          </div>
        )}

        {/* TAB CONTENT: BOARD READINESS TAB */}
        {activeTab === 'readiness' && (
          <div>
            <BoardReadinessView
              initialSearchQuery={searchQuery}
              onOpenFilterManager={() => handleTabChange('filters')}
              onStartSubjectPractice={(subject, searchTxt, filter, sort, options) => {
                const effectiveQuery = (searchTxt || searchQuery || '').trim();
                startPracticeAreaSession(subject, {
                  searchQuery: effectiveQuery,
                  filter,
                  sort,
                  resume: options?.resume,
                  startFresh: options?.startFresh,
                  missedOnly: options?.missedOnly,
                  limit: options?.limit
                }).catch((err: unknown) => {
                  const errorMsg = err instanceof Error ? err.message : 'Could not launch practice area session';
                  toast.error(errorMsg);
                });
              }}
            />
          </div>
        )}
      </div>

      {/* MODALS */}
      {/* 1. Deck Manager (Create / Edit Deck & Cards) */}

      {isCreatingDeck && (
        <DeckManager
          initialDeck={editingDeck}
          defaultCategory={
            selectedCategory !== 'All'
              ? (selectedCategory as DeckCategory)
              : (currentTrack === 'NMAT' ? 'Verbal' : 'Clinical Nutrition')
          }
          onSaveDeck={createDeck}
          onUpdateDeck={updateDeck}
          onAddCard={addCard}
          onUpdateCard={updateCard}
          onDeleteCard={deleteCard}
          onClose={() => {
            setIsCreatingDeck(false);
            setEditingDeck(null);
          }}
        />
      )}



      {/* 3. Import / Export Modal */}
      {isImportExportOpen && (
        <ImportExportModal
          decks={decks}
          selectedDeckId={selectedExportDeckId}
          onImportSuccess={loadDecks}
          onClose={() => {
            setIsImportExportOpen(false);
            setSelectedExportDeckId(null);
          }}
        />
      )}

      {/* 4. Settings & Theme Modal */}
      {isSettingsOpen && (
        <SettingsModal
          preferences={preferences}
          onUpdatePreferences={updatePreferences}
          onResetDecks={resetDecks}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}

      {/* 5. Cloud Sync & Auth Modal */}
      {isAuthModalOpen && (
        <AuthModal
          user={user}
          syncStatus={syncStatus}
          localDecksCount={decks.length}
          onSyncNow={syncWithCloud}
          onResetLocalAndPullFromCloud={resetLocalAndPullFromCloud}
          onClose={() => setIsAuthModalOpen(false)}
        />
      )}

      {/* 6. Launch Mock Board (CBLE) Confirmation Modal */}
      {isConfirmCBLEOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs animate-in fade-in">
          <div className="bg-[var(--bg-surface)] text-[var(--text-main)] rounded-3xl border border-[var(--border-color)] shadow-2xl max-w-md w-full p-5 sm:p-6 space-y-4 animate-in zoom-in-95">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/20">
                  <Brain className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base sm:text-lg text-[var(--text-main)] leading-snug">
                    {currentTrack === 'NMAT' ? 'Launch NMAT Simulation?' : 'Launch Mock Board Exam?'}
                  </h3>
                  <p className={`text-[11px] font-semibold uppercase tracking-wider ${
                    currentTrack === 'NMAT' ? 'text-sky-600 dark:text-sky-400' : 'text-emerald-600 dark:text-emerald-400'
                  }`}>
                    {currentTrack === 'NMAT' ? 'Official CEM NMAT Assessment' : 'Official NDLE PRC-CBLE Simulation'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsConfirmCBLEOpen(false)}
                className="text-[var(--text-subtle)] hover:text-[var(--text-main)] p-1 rounded-lg hover:bg-[var(--bg-surface-subtle)] cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 py-1 text-xs text-[var(--text-muted)] leading-relaxed">
              {/* Interface Selection */}
              {currentTrack === 'NMAT' ? (
                <div className="p-3 rounded-xl border border-blue-600/30 bg-blue-500/10 text-blue-800 dark:text-blue-200 flex items-center justify-between gap-2">
                  <div>
                    <span className="block text-xs font-black">CEM / Mettl Online Assessment UI</span>
                    <span className="block text-[10px] opacity-80">Official NMAT computer-based testing interface</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-600 text-white shrink-0">NMAT Mode</span>
                </div>
              ) : (
                <div>
                  <span className="text-[11px] font-bold text-[var(--text-main)] block mb-1.5 uppercase tracking-wider">
                    Select Assessment Interface:
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCbleInterface('mettl')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        cbleInterface === 'mettl'
                          ? 'border-blue-600 bg-blue-500/10 text-blue-700 dark:text-blue-300 font-bold ring-2 ring-blue-500/20'
                          : 'border-[var(--border-color)] bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
                      }`}
                    >
                      <span className="block text-xs font-black">CEM / Mettl UI</span>
                      <span className="block text-[10px] text-[var(--text-subtle)] font-medium">Modern Online Exam View</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCbleInterface('cble')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        cbleInterface === 'cble'
                          ? 'border-[#00838f] bg-[#00838f]/10 text-[#00838f] font-bold ring-2 ring-[#00838f]/20'
                          : 'border-[var(--border-color)] bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
                      }`}
                    >
                      <span className="block text-xs font-black">PRC CBLE UI</span>
                      <span className="block text-[10px] text-[var(--text-subtle)] font-medium">Classic PRC Examination Room</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Item Count Selector */}
              <div>
                <span className="text-[11px] font-bold text-[var(--text-main)] block mb-1.5 uppercase tracking-wider">
                  Select Exam Length:
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCbleItemCount(100)}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      cbleItemCount === 100
                        ? "border-[#00838f] bg-[#00838f]/10 text-[#00838f] font-bold ring-2 ring-[#00838f]/20"
                        : "border-[var(--border-color)] bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] hover:text-[var(--text-main)]"
                    }`}
                  >
                    <span className="block text-xs font-black">100 Questions</span>
                    <span className="block text-[10px] text-[var(--text-subtle)] font-medium">120 Mins (2.0 Hrs)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCbleItemCount(200)}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      cbleItemCount === 200
                        ? "border-[#00838f] bg-[#00838f]/10 text-[#00838f] font-bold ring-2 ring-[#00838f]/20"
                        : "border-[var(--border-color)] bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] hover:text-[var(--text-main)]"
                    }`}
                  >
                    <span className="block text-xs font-black">200 Questions</span>
                    <span className="block text-[10px] text-[var(--text-subtle)] font-medium">240 Mins (4.0 Hrs)</span>
                  </button>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] space-y-2">
                <div className="flex items-center gap-2 text-[var(--text-main)] font-bold text-xs">
                  <Clock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    Timed {cbleItemCount === 200 ? "4-Hour Examination (240 Minutes)" : "2-Hour Examination (120 Minutes)"}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] leading-normal">
                  You are about to start a full-length {cbleItemCount}-question simulation in {(currentTrack === 'NMAT' || cbleInterface === 'mettl') ? 'CEM Mercer Mettl' : 'PRC CBLE'} interface mode. Please ensure an uninterrupted study block.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)]">
                  <span className="font-bold text-[var(--text-main)] block">{cbleItemCount} Questions</span>
                  <span className="text-[var(--text-muted)]">{currentTrack === 'NMAT' ? 'Official NMAT Ratio' : 'Official NDLE TOS ratio'}</span>
                </div>
                <div className="p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)]">
                  <span className="font-bold text-[var(--text-main)] block">{currentTrack === 'NMAT' ? 'Percentile Rank' : '80% Passing GWA'}</span>
                  <span className="text-[var(--text-muted)]">{currentTrack === 'NMAT' ? 'Immediate Scoring' : '≥50% each subject cut-off'}</span>
                </div>
              </div>

              <p className="text-[11px] text-[var(--text-subtle)] leading-normal">
                Includes digital countdown timer, scratchpad formula access, question roadmap, and immediate scoring with comprehensive author rationales.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--border-color)]">
              <button
                type="button"
                onClick={() => setIsConfirmCBLEOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <Link
                href={`/cble?count=${cbleItemCount}&mode=${currentTrack === 'NMAT' ? 'mettl' : cbleInterface}&track=${currentTrack.toLowerCase()}`}
                onClick={() => setIsConfirmCBLEOpen(false)}
                className={`px-5 py-2 rounded-xl text-white text-xs font-bold shadow-sm transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
                  (currentTrack === 'NMAT' || cbleInterface === 'mettl') ? 'bg-[#0070ba] hover:bg-[#095594]' : 'bg-[#00a2d9] hover:bg-[#0284c7]'
                }`}
              >
                <span>Begin Examination</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
