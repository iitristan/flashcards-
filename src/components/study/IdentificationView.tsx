'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Sparkles, Send, CheckCircle2, AlertCircle, XCircle, ArrowRight, Tag, BookOpen, Loader2 } from 'lucide-react';
import { Flashcard, ReviewRating, AIGradeResponse, MCExplanationResponse, getCardProgressInfo } from '@/types';
import { isNmatDeck } from '@/types/nmat';
import { soundEffects } from '@/lib/soundEffects';
import { useNutriStore } from '@/lib/store/useNutriStore';
import { FormattedCardText } from './FormattedCardText';
import { SelfNoteInput } from './SelfNoteInput';
import { GoogleAiOverview } from './GoogleAiOverview';

interface IdentificationViewProps {

  card: Flashcard;
  onAnswer: (result: {
    rating: ReviewRating;
    isCorrect: boolean;
    userAnswer: string;
    verdict: 'correct' | 'partially_correct' | 'incorrect';
    feedback: string;
  }) => void;
  isExpired?: boolean;
}

export const IdentificationView: React.FC<IdentificationViewProps> = ({
  card,
  onAnswer,
  isExpired = false
}) => {
  const { preferences, activeSession } = useNutriStore();
  const activeSparkle = activeSession?.sparkleStyle || preferences.sparkleStyle || 'clinical';
  const activeDesign = preferences.cardDesign || 'modern';
  const cardProgress = getCardProgressInfo(card);

  const sparkleClass = {
    clinical: 'ring-1 ring-teal-500/25 shadow-teal-500/5 border-teal-500/30',
    vibrant: 'ring-1 ring-amber-500/30 shadow-amber-500/10 border-amber-500/40',
    cosmic: 'ring-1 ring-purple-500/30 shadow-purple-500/10 border-purple-500/40',
    minimal: 'ring-1 ring-slate-400/20 border-slate-300 dark:border-slate-700',
  }[activeSparkle];

  const designRadius = activeDesign === 'compact' ? 'rounded-xl' : activeDesign === 'classic' ? 'rounded-lg' : 'rounded-2xl';

  const [inputAnswer, setInputAnswer] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [gradeResult, setGradeResult] = useState<AIGradeResponse | null>(null);
  const [aiExplanation, setAiExplanation] = useState<MCExplanationResponse | null>(card.aiExplanation || null);
  const [isLoadingAi, setIsLoadingAi] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Reset input and grade ONLY when navigating to a new card
  useEffect(() => {
    setInputAnswer('');
    setGradeResult(null);
    setAiExplanation(card.aiExplanation || null);
    setIsLoadingAi(false);
  }, [card.id]);

  // Sync AI explanation if updated externally without clearing the user's graded answer
  useEffect(() => {
    if (card.aiExplanation && (card.aiExplanation.whyRight || card.aiExplanation.searchOverview)) {
      setAiExplanation(card.aiExplanation);
    }
  }, [card.aiExplanation]);

  // Pre-load cached AI explanation whenever card.id changes
  useEffect(() => {
    let isCancelled = false;

    if (card.aiExplanation && (card.aiExplanation.whyRight || card.aiExplanation.searchOverview)) {
      setAiExplanation(card.aiExplanation);
      return;
    }

    const checkExistingExplanation = async () => {
      try {
        const res = await fetch('/api/explain-mc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: card.front,
            userAnswer: card.back,
            correctAnswer: card.back,
            allOptions: [card.back],
            rationale: card.rationale || '',
            cacheOnly: true
          })
        });

        if (!isCancelled && res.ok) {
          const data = await res.json();
          if (data && (data.whyRight || data.searchOverview) && !data.unavailable) {
            setAiExplanation(data);
          }
        }
      } catch {
        // Silently ignore background check
      }
    };

    checkExistingExplanation();

    return () => {
      isCancelled = true;
    };
  }, [card.id, card.front, card.back, card.rationale]);

  const resolveCardContext = useCallback(() => {
    const store = useNutriStore.getState();
    const parentDeck = store.decks.find(d => d.id === card.deckId || d.cards?.some(c => c.id === card.id));
    const track: 'NDLE' | 'NMAT' =
      (Boolean(card.nmatSubject) || (parentDeck ? isNmatDeck(parentDeck) : store.currentTrack === 'NMAT'))
        ? 'NMAT'
        : 'NDLE';
    const subject = track === 'NMAT'
      ? (card.nmatSubject || (parentDeck?.category as string) || '')
      : (card.ndleSubject || (parentDeck?.category as string) || '');
    return { track, subject };
  }, [card.deckId, card.id, card.nmatSubject, card.ndleSubject]);

  const fetchAiExplanation = useCallback(async (userChoice: string) => {
    setIsLoadingAi(true);
    try {
      const { track, subject } = resolveCardContext();
      const res = await fetch('/api/explain-mc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: card.front,
          userAnswer: userChoice,
          correctAnswer: card.back,
          allOptions: [card.back, userChoice].filter(Boolean),
          rationale: card.rationale || '',
          track,
          subject,
          apiKey: preferences.geminiApiKey || undefined
        })
      });
      if (res.ok) {
        const data: MCExplanationResponse = await res.json();
        setAiExplanation(data);
        if (data && (data.whyRight || data.searchOverview) && !data.unavailable) {
          useNutriStore.getState().updateCard(card.deckId, card.id, {
            aiExplanation: data,
            rationale: card.rationale || data.whyRight || data.searchOverview || ''
          });
        }
      } else {
        const errData = await res.json().catch(() => null);
        setAiExplanation({
          whyRight: '',
          isAiPowered: false,
          unavailable: true,
          error: errData?.error || `Service temporarily unavailable (${res.status})`,
          authorRationale: card.rationale || undefined
        });
      }
    } catch (err: unknown) {
      console.warn('Failed to fetch AI explanation in Identification:', err);
      setAiExplanation({
        whyRight: '',
        isAiPowered: false,
        unavailable: true,
        error: err instanceof Error ? err.message : 'Network error',
        authorRationale: card.rationale || undefined
      });
    } finally {
      setIsLoadingAi(false);
    }
  }, [card.id, card.deckId, card.front, card.back, card.rationale, preferences.geminiApiKey, resolveCardContext]);

  const handleSubmit = useCallback(async (overrideAnswer?: string) => {
    const textToSubmit = overrideAnswer !== undefined ? overrideAnswer : inputAnswer;
    if (isSubmitting || gradeResult) return;

    setIsSubmitting(true);

    try {
      const { track, subject } = resolveCardContext();
      const response = await fetch('/api/check-answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: card.front,
          targetAnswer: card.back,
          userAnswer: textToSubmit,
          rationale: card.rationale,
          track,
          subject,
          apiKey: preferences.geminiApiKey || undefined
        })
      });

      if (!response.ok) {
        throw new Error('Failed to evaluate answer');
      }

      const result: AIGradeResponse = await response.json();
      setGradeResult(result);

      if (result.verdict === 'correct') {
        soundEffects.playCorrect();
      } else if (result.verdict === 'partially_correct') {
        soundEffects.playRating('good');
      } else {
        soundEffects.playIncorrect();
      }
    } catch {
      // Fallback evaluation
      const isExact = textToSubmit.trim().toLowerCase() === card.back.trim().toLowerCase();
      const fallbackResult: AIGradeResponse = {
        verdict: isExact ? 'correct' : 'incorrect',
        score: isExact ? 100 : 0,
        feedback: isExact ? 'Correct answer!' : 'Review the definition below.',
        rationale: card.rationale,
        suggestedAnswer: card.back
      };
      setGradeResult(fallbackResult);
      if (isExact) {
        soundEffects.playCorrect();
      } else {
        soundEffects.playIncorrect();
      }
    } finally {
      setIsSubmitting(false);
    }
  }, [card.front, card.back, card.rationale, inputAnswer, isSubmitting, gradeResult, preferences.geminiApiKey, resolveCardContext]);

  // Auto focus input on mount
  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 150);
    return () => clearTimeout(timer);
  }, []);

  // Handle timer expiration
  useEffect(() => {
    if (isExpired && !gradeResult && !isSubmitting) {
      const timer = setTimeout(() => {
        handleSubmit('Time Expired');
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isExpired, gradeResult, isSubmitting, handleSubmit]);

  const handleNext = () => {
    if (!gradeResult) return;

    let rating: ReviewRating = 'again';
    let isCorrect = false;

    if (gradeResult.verdict === 'correct') {
      rating = 'easy';
      isCorrect = true;
    } else if (gradeResult.verdict === 'partially_correct') {
      rating = 'hard';
      isCorrect = true;
    } else {
      rating = 'again';
      isCorrect = false;
    }

    onAnswer({
      rating,
      isCorrect,
      userAnswer: inputAnswer,
      verdict: gradeResult.verdict,
      feedback: gradeResult.feedback
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!gradeResult && !isSubmitting && inputAnswer.trim().length > 0) {
        handleSubmit();
      } else if (gradeResult) {
        handleNext();
      }
    }
  };

  const verdictConfig = {
    correct: {
      label: 'Correct! 🌟',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
      icon: CheckCircle2,
      borderClass: 'border-emerald-500 ring-2 ring-emerald-400/30'
    },
    partially_correct: {
      label: 'Partially Correct ✨',
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
      icon: AlertCircle,
      borderClass: 'border-amber-500 ring-2 ring-amber-400/30'
    },
    incorrect: {
      label: 'Needs Review 📖',
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
      icon: XCircle,
      borderClass: 'border-rose-500 ring-2 ring-rose-400/30'
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto flex flex-col items-center space-y-6">
      {/* Question Card */}
      <div className={`w-full ${designRadius} p-6 sm:p-7 bg-[var(--bg-surface)] border ${sparkleClass} shadow-xs space-y-3`}>
        {/* Tags */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Progression Stage Badge */}
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                cardProgress.stage === 'mastered'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                  : cardProgress.stage === 'developing'
                  ? 'bg-indigo-50 text-indigo-800 border-indigo-300 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800'
                  : cardProgress.stage === 'learning'
                  ? 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                  : 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
              }`}
            >
              {cardProgress.stageLabel}
              {cardProgress.stage !== 'new' && ` · Box ${cardProgress.leitnerBox}`}
              {cardProgress.totalReviews > 0 && ` (${cardProgress.totalReviews} rev)`}
            </span>

            {(card.tags || []).map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[10px] font-medium bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] border border-[var(--border-subtle)]"
              >
                <Tag className="w-3 h-3 text-[var(--primary)]" />
                {tag}
              </span>
            ))}
          </div>

          <span className="inline-flex items-center gap-1 text-xs font-semibold text-purple-600 dark:text-purple-400">
            <Sparkles className="w-3.5 h-3.5" /> AI Identification
          </span>
        </div>

        {/* Prompt */}
        <div className="py-2">
          <div className="text-lg sm:text-xl font-bold text-[var(--text-main)] leading-relaxed">
            <FormattedCardText content={card.front} />
          </div>
        </div>
      </div>

      {/* Answer Input Box */}
      <div className="w-full space-y-3">
        <div className="relative">
          <textarea
            ref={inputRef}
            rows={3}
            value={inputAnswer}
            onChange={(e) => setInputAnswer(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isSubmitting || gradeResult !== null}
            aria-label="Clinical identification answer input"
            placeholder="Type your answer, formula, or medical term here... (Press Enter to submit)"
            className={`w-full p-4 rounded-xl bg-[var(--bg-surface)] border transition-all outline-none text-sm sm:text-base font-normal text-[var(--text-main)] placeholder:text-[var(--text-subtle)] resize-none shadow-xs ${
              gradeResult
                ? verdictConfig[gradeResult.verdict].borderClass
                : 'border-[var(--border-color)] focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary-light)]'
            }`}
          />

          {!gradeResult && (
            <div className="absolute right-3 bottom-3">
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => handleSubmit()}
                disabled={isSubmitting || inputAnswer.trim().length === 0}
                aria-label="Submit clinical response"
                className="p-2.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 disabled:hover:bg-[var(--primary)] text-white shadow-xs transition-all flex items-center justify-center"
                title="Submit Answer"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </motion.button>
            </div>
          )}
        </div>

        {/* AI Loading state */}
        {isSubmitting && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-semibold border border-emerald-200 dark:border-emerald-800"
          >
            <Sparkles className="w-4 h-4 animate-spin text-[var(--primary)]" />
            <span>Analyzing your clinical response...</span>
          </motion.div>
        )}
      </div>

      {/* AI Grade Result Drawer */}
      <AnimatePresence>
        {gradeResult && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            role="region"
            aria-live="polite"
            aria-label="Grading evaluation"
            className="w-full space-y-4"
          >
            <div className="p-5 sm:p-6 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] shadow-xs space-y-3.5">
              {/* Verdict Header */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {React.createElement(verdictConfig[gradeResult.verdict].icon, {
                    className: `w-5 h-5 ${
                      gradeResult.verdict === 'correct'
                        ? 'text-emerald-600'
                        : gradeResult.verdict === 'partially_correct'
                        ? 'text-amber-600'
                        : 'text-rose-600'
                    }`
                  })}
                  <span className="font-bold text-sm text-[var(--text-main)]">
                    {verdictConfig[gradeResult.verdict].label}
                  </span>
                </div>

                <span
                  className={`px-2.5 py-0.5 rounded-md text-xs font-semibold border ${verdictConfig[gradeResult.verdict].badgeClass}`}
                >
                  Score: {gradeResult.score}%
                </span>
              </div>

              {/* AI Feedback */}
              <div className="p-3 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs sm:text-sm font-normal text-[var(--text-main)]">
                <div className="flex items-center gap-1.5 font-semibold text-purple-600 dark:text-purple-400 mb-1 text-[11px] uppercase tracking-wider">
                  <Sparkles className="w-3 h-3" /> Professor Feedback
                </div>
                {gradeResult.feedback}
              </div>

              {/* Target Key Answer */}
              <div className="space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-subtle)]">
                  Expected Board Key
                </span>
                <div className="text-sm font-semibold text-[var(--primary)]">
                  <FormattedCardText content={gradeResult.suggestedAnswer || card.back} />
                </div>
              </div>

              {/* Scientific Rationale */}
              {card.rationale && card.rationale.trim() ? (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-main)]">
                    <BookOpen className="w-3.5 h-3.5 text-[var(--primary)]" />
                    <span>Clinical / Exam Rationale</span>
                  </div>
                  <div className="text-xs text-[var(--text-muted)] leading-relaxed">
                    <FormattedCardText content={card.rationale} />
                  </div>
                </div>
              ) : null}
            </div>

            {/* On-Demand AI Overview Button (Save Tokens - Only Fetches When Clicked) */}
            {!aiExplanation && !isLoadingAi && (
              <div className="flex items-center justify-between gap-2 p-2.5 sm:p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] shadow-xs">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-muted)] min-w-0">
                  <Sparkles className={`w-4 h-4 flex-shrink-0 ${gradeResult.verdict === 'correct' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'}`} />
                  <span className="truncate">Clinical AI Breakdown</span>
                </div>
                <button
                  type="button"
                  onClick={() => fetchAiExplanation(inputAnswer || card.back)}
                  className={`px-3 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-main)] transition-all shadow-xs flex items-center gap-1.5 flex-shrink-0 whitespace-nowrap active:scale-95 cursor-pointer ${
                    gradeResult.verdict === 'correct'
                      ? 'hover:bg-emerald-500/10 hover:border-emerald-500/30 hover:text-emerald-700 dark:hover:text-emerald-300'
                      : 'hover:bg-amber-500/10 hover:border-amber-500/30 hover:text-amber-700 dark:hover:text-amber-300'
                  }`}
                >
                  <Sparkles className={`w-3.5 h-3.5 flex-shrink-0 ${gradeResult.verdict === 'correct' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'}`} />
                  <span>AI Overview</span>
                </button>
              </div>
            )}

            {/* Google-Style AI Overview & Literature Citations */}
            {(aiExplanation || isLoadingAi) && (
              <GoogleAiOverview
                explanation={aiExplanation}
                isLoading={isLoadingAi}
                onRetry={() => fetchAiExplanation(inputAnswer || card.back)}
                correctAnswer={card.back}
                userAnswer={inputAnswer}
                isCorrect={gradeResult.verdict === 'correct'}
              />
            )}

            {/* Self-Notes & Card Correction Per Item */}
            <SelfNoteInput
              cardId={card.id}
              deckId={card.deckId}
              card={card}
              initialNote={card.userNotes || ''}
            />

            {/* Next Button */}
            <button
              onClick={handleNext}
              className="w-full py-3.5 px-4 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] active:scale-[0.99] text-white font-bold text-sm shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Next Question</span>
              <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-black/20 text-[11px] font-mono font-medium">
                Enter ↵
              </kbd>
              <ArrowRight className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

