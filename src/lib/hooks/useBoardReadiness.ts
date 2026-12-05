"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useNutriStore } from "@/lib/store/useNutriStore";
import { deckService } from "@/lib/services/deckService";
import {
  generateBoardReadinessReport,
  generateNmatReadinessReport,
  resolveCardSubject,
  resolveNmatCardSubject,
} from "@/lib/services/boardReadinessService";
import {
  applyNDLETagToCard,
  batchClassifyCards,
} from "@/lib/services/ndleClassifierService";
import {
  BoardReadinessReport,
  NDLESubject,
  NDLE_SUBJECT_CONFIGS,
} from "@/types/ndle";
import {
  NMATReadinessReport,
  NMAT_SUBJECT_CONFIGS,
  isNmatDeck,
} from "@/types/nmat";
import { StudyLogEntry } from "@/types";

function getStoredCbleAttempts(): Array<{
  subject: string;
  isCorrect: boolean;
  timestamp: string;
  track?: string;
}> {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem("cble_exam_history");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const attempts: Array<{
      subject: string;
      isCorrect: boolean;
      timestamp: string;
      track?: string;
    }> = [];

    for (const exam of parsed) {
      const timestamp = exam.completedAt || new Date().toISOString();
      const examTrack = exam.track;

      if (exam.categoryBreakdown && typeof exam.categoryBreakdown === "object" && Object.keys(exam.categoryBreakdown).length > 0) {
        for (const [catName, stats] of Object.entries(exam.categoryBreakdown)) {
          const s = stats as { total?: number; correct?: number };
          const total = s?.total || 0;
          const correct = s?.correct || 0;
          for (let i = 0; i < correct; i++) {
            attempts.push({ subject: catName, isCorrect: true, timestamp, track: examTrack });
          }
          for (let i = 0; i < Math.max(0, total - correct); i++) {
            attempts.push({ subject: catName, isCorrect: false, timestamp, track: examTrack });
          }
        }
      } else if (typeof exam.totalQuestions === "number" && typeof exam.correctCount === "number") {
        const total = exam.totalQuestions;
        const correct = exam.correctCount;
        const subject = exam.subject || "Clinical";
        for (let i = 0; i < correct; i++) {
          attempts.push({ subject, isCorrect: true, timestamp, track: examTrack });
        }
        for (let i = 0; i < Math.max(0, total - correct); i++) {
          attempts.push({ subject, isCorrect: false, timestamp, track: examTrack });
        }
      } else if (exam.userAnswers && typeof exam.userAnswers === "object") {
        for (const ans of Object.values(exam.userAnswers)) {
          const cast = ans as {
            isCorrect?: boolean;
            subject?: string;
            timestamp?: string;
          };
          if (typeof cast?.isCorrect === "boolean") {
            attempts.push({
              subject: cast.subject || exam.subject || "Clinical",
              isCorrect: cast.isCorrect,
              timestamp: cast.timestamp || timestamp,
              track: examTrack,
            });
          }
        }
      }
    }
    return attempts;
  } catch {
    return [];
  }
}

export function useBoardReadiness() {
  const decks = useNutriStore((s) => s.decks);
  const loadDecks = useNutriStore((s) => s.loadDecks);
  const currentTrack = useNutriStore((s) => s.currentTrack);
  const setExamTrack = useNutriStore((s) => s.setExamTrack);

  const [reviewLogs, setReviewLogs] = useState<StudyLogEntry[]>([]);
  const [cbleAttempts, setCbleAttempts] = useState<
    Array<{ subject: string; isCorrect: boolean; timestamp: string; track?: string }>
  >([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(true);
  const [isCategorizing, setIsCategorizing] = useState(false);
  const [categorizeProgress, setCategorizeProgress] = useState<{
    current: number;
    total: number;
  }>({ current: 0, total: 0 });
  const hasLoadedOnce = useRef(false);

  const fetchLogs = useCallback(async () => {
    try {
      setIsLoadingLogs(true);
      const logs = await deckService.getReviewLogs();
      setReviewLogs(logs);
      setCbleAttempts(getStoredCbleAttempts());
      hasLoadedOnce.current = true;
    } catch (e) {
      console.warn("Failed to reload review logs for board readiness:", e);
    } finally {
      setIsLoadingLogs(false);
    }
  }, []);

  // Load logs and CBLE attempts once asynchronously on mount so initial tab click renders immediately
  useEffect(() => {
    if (hasLoadedOnce.current) return;
    let isMounted = true;

    Promise.resolve().then(async () => {
      try {
        const logs = await deckService.getReviewLogs();
        const storedAttempts = getStoredCbleAttempts();
        if (isMounted) {
          setReviewLogs(logs);
          setCbleAttempts(storedAttempts);
          setIsLoadingLogs(false);
          hasLoadedOnce.current = true;
        }
      } catch (e) {
        console.warn("Failed to load review logs for board readiness:", e);
        if (isMounted) {
          setIsLoadingLogs(false);
        }
      }
    });

    return () => {
      isMounted = false;
    };
  }, []);

  // NDLE Report (strictly NDLE decks)
  const report: BoardReadinessReport = useMemo(() => {
    if (currentTrack !== "NDLE") {
      return generateBoardReadinessReport([], [], []);
    }
    const ndleAttempts = cbleAttempts.filter((a) => a.track !== "nmat");
    return generateBoardReadinessReport(decks, reviewLogs, ndleAttempts);
  }, [currentTrack, decks, reviewLogs, cbleAttempts]);

  // NMAT Report (strictly NMAT decks & 8 NMAT subjects)
  const preferences = useNutriStore((s) => s.preferences);
  const nmatReport: NMATReadinessReport = useMemo(() => {
    if (currentTrack !== "NMAT") {
      return generateNmatReadinessReport([], [], [], preferences.nmatTargetPercentile ?? 90);
    }
    const nmatAttempts = cbleAttempts.filter((a) => (a.track || "").toLowerCase() === "nmat");
    return generateNmatReadinessReport(decks, reviewLogs, nmatAttempts, preferences.nmatTargetPercentile ?? 90);
  }, [currentTrack, decks, reviewLogs, cbleAttempts, preferences.nmatTargetPercentile]);

  // Count unclassified cards strictly within NDLE decks (never NMAT decks)
  const unclassifiedCardsCount = useMemo(() => {
    if (currentTrack === "NMAT") return 0;
    let count = 0;
    for (const d of decks) {
      if (isNmatDeck(d)) continue;
      for (const c of d.cards || []) {
        if (
          !c.ndleSubject &&
          !(c.tags || []).some((t) => ["nbcd", "cphn", "ffss"].includes(t.toLowerCase()))
        ) {
          count++;
        }
      }
    }
    return count;
  }, [decks, currentTrack]);

  const autoClassifyAllCards = useCallback(async () => {
    setIsCategorizing(true);
    try {
      const allDecks = await deckService.getDecks();
      const updatedDecks = [...allDecks];

      const targets: Array<{
        deckId: string;
        cardIndex: number;
        card: typeof allDecks[0]["cards"][0];
      }> = [];
      for (let d = 0; d < updatedDecks.length; d++) {
        const deck = updatedDecks[d];
        if (isNmatDeck(deck)) continue;
        for (let c = 0; c < (deck.cards || []).length; c++) {
          const card = deck.cards[c];
          if (!card.ndleSubject) {
            targets.push({ deckId: deck.id, cardIndex: c, card });
          }
        }
      }

      if (targets.length === 0) {
        setIsCategorizing(false);
        return { updatedCount: 0 };
      }

      setCategorizeProgress({ current: 0, total: targets.length });

      const classifiedResults = await batchClassifyCards(
        targets.map((t) => t.card),
        (current, total) => setCategorizeProgress({ current, total })
      );

      for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        const res = classifiedResults[i];
        if (res && res.classification) {
          const deck = updatedDecks.find((d) => d.id === target.deckId);
          if (deck && deck.cards[target.cardIndex]) {
            deck.cards[target.cardIndex] = applyNDLETagToCard(
              deck.cards[target.cardIndex],
              res.classification.subject
            );
          }
        }
      }

      await deckService.setAllDecks(updatedDecks);
      await loadDecks();
      await fetchLogs();

      return { updatedCount: targets.length };
    } finally {
      setIsCategorizing(false);
    }
  }, [fetchLogs, loadDecks]);

  const overrideCardSubject = useCallback(
    async (deckId: string, cardId: string, newSubject: NDLESubject) => {
      const currentDecks = await deckService.getDecks();
      const targetDeck = currentDecks.find((d) => d.id === deckId);
      if (!targetDeck) return;

      const card = targetDeck.cards?.find((c) => c.id === cardId);
      if (!card) return;

      const updatedCard = applyNDLETagToCard(card, newSubject);
      await deckService.updateCard(deckId, cardId, updatedCard);
      await loadDecks();
    },
    [loadDecks]
  );

  return {
    currentTrack,
    setExamTrack,
    report,
    nmatReport,
    reviewLogs,
    isLoadingLogs,
    isCategorizing,
    categorizeProgress,
    unclassifiedCardsCount,
    refresh: fetchLogs,
    autoClassifyAllCards,
    overrideCardSubject,
    resolveCardSubject,
    resolveNmatCardSubject,
    subjectConfigs: NDLE_SUBJECT_CONFIGS,
    nmatSubjectConfigs: NMAT_SUBJECT_CONFIGS,
  };
}
