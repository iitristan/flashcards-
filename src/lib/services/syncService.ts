/* eslint-disable @typescript-eslint/no-explicit-any */
import { Deck, Flashcard, DeckPlaylist, UserPreferences, StudySessionState, StudyLogEntry } from '@/types';
import { computeDeckStats } from '@/lib/services/flashcardService';

export interface CloudUser {
  id: string;
  email?: string;
}

export class SyncService {
  public static readonly SHARED_WORKSPACE_UUID = '00000000-0000-0000-0000-000000000001';

  private cachedUser: CloudUser | null = {
    id: SyncService.SHARED_WORKSPACE_UUID,
    email: 'student@nutrianki.local',
  };

  private pendingStudyLogs: StudyLogEntry[] = [];
  private logFlushTimeout: any = null;

  public checkQuotaError(_errMessage?: string): boolean {
    return false;
  }

  public isCloudAvailable(): boolean {
    return true;
  }

  clearUserCache() {
    this.cachedUser = {
      id: SyncService.SHARED_WORKSPACE_UUID,
      email: 'student@nutrianki.local',
    };
  }

  async getCurrentUser(): Promise<CloudUser | null> {
    if (this.cachedUser) {
      return this.cachedUser;
    }
    this.cachedUser = {
      id: SyncService.SHARED_WORKSPACE_UUID,
      email: 'student@nutrianki.local',
    };
    return this.cachedUser;
  }

  /**
   * Pulls all decks and cards in lightweight, safe batches (< 2 MB per batch).
   * Completely avoids Vercel's 4.5 MB serverless response limit.
   */
  async pullAllDecksInBatches(onProgress?: (progress: number, message: string) => void): Promise<{ decks: Deck[]; totalCards: number }> {
    const limit = 15;
    let offset = 0;
    const allRawDecks: any[] = [];
    const cardsByDeck = new Map<string, Flashcard[]>();
    let totalDecksCount = 87;

    while (true) {
      const url = `/api/sync?action=pullDecksBatch&offset=${offset}&limit=${limit}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Failed to fetch deck batch at offset ${offset}`);
      }
      const json = await res.json();
      if (!json.ok) {
        throw new Error(json.error || 'Failed to fetch deck batch');
      }

      totalDecksCount = json.totalDecks || totalDecksCount;
      const rawDecks = json.decks || [];
      const rawCards = json.cards || [];

      for (const raw of rawCards) {
        if (!raw.front?.trim() && !raw.back?.trim()) continue;
        const card: Flashcard = {
          id: raw.id,
          deckId: raw.deck_id,
          front: raw.front,
          back: raw.back,
          rationale: raw.rationale || '',
          options: Array.isArray(raw.options) ? raw.options : undefined,
          tags: Array.isArray(raw.tags) ? raw.tags : [],
          ndleSubject: raw.ndle_subject || undefined,
          nmatSubject: raw.nmat_subject || undefined,
          practiceAreaId: raw.practice_area_id || undefined,
          unassigned: raw.unassigned === true ? true : undefined,
          difficulty: raw.difficulty || undefined,
          leitnerBox: raw.leitner_box || 1,
          userNotes: raw.user_notes || '',
          sm2: raw.sm2 || {
            interval: 0,
            easeFactor: 2.5,
            repetitions: 0,
            dueDate: new Date().toISOString(),
          },
          lastReviewedAt: raw.last_reviewed_at || null,
          createdAt: raw.created_at,
          updatedAt: raw.updated_at,
        };
        const list = cardsByDeck.get(raw.deck_id) || [];
        list.push(card);
        cardsByDeck.set(raw.deck_id, list);
      }

      allRawDecks.push(...rawDecks);
      offset = json.nextOffset !== undefined ? json.nextOffset : (offset + rawDecks.length);

      if (onProgress) {
        const pct = Math.min(100, Math.round((allRawDecks.length / totalDecksCount) * 100));
        onProgress(pct, `Synchronizing decks (${allRawDecks.length}/${totalDecksCount})...`);
      }

      if (!json.hasMore || rawDecks.length === 0 || offset >= totalDecksCount) {
        break;
      }
    }

    const finalDecks: Deck[] = allRawDecks.map((raw: any) => {
      const cards = cardsByDeck.get(raw.id) || [];
      const resolvedTrack = (raw.track || (Array.isArray(raw.tags) && raw.tags.includes('track:nmat') ? 'NMAT' : 'NDLE')) as any;
      return {
        id: raw.id,
        title: raw.title,
        description: raw.description || '',
        category: raw.category || (resolvedTrack === 'NMAT' ? 'Verbal' : 'Clinical Nutrition'),
        icon: raw.icon || (resolvedTrack === 'NMAT' ? 'Calculator' : '🥑'),
        color: raw.color || '#7FA98B',
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        track: resolvedTrack,
        cards,
        stats: computeDeckStats(cards),
        createdAt: raw.created_at,
        updatedAt: raw.updated_at,
      };
    });

    const totalCards = finalDecks.reduce((sum, d) => sum + d.cards.length, 0);
    return { decks: finalDecks, totalCards };
  }

  /**
   * Pulls decks, cards, playlists, preferences, and sessions from PostgreSQL.
   * Supports delta/incremental fetching via `since` timestamp to slash egress.
   */
  async pullFromCloud(since?: string): Promise<{
    decks: Deck[];
    playlists: DeckPlaylist[];
    preferences?: UserPreferences | null;
    activeSession?: StudySessionState | null;
    upToDate?: boolean;
    isDelta?: boolean;
    latestTimestamp?: string;
    totalDecks?: number;
    totalCards?: number;
    isEmpty: boolean;
  } | null> {
    // When no since timestamp is provided (cold-start / full reset):
    // Use batched pulling to guarantee safe transfer under Vercel's 4.5MB payload limit
    if (!since) {
      try {
        const { decks, totalCards } = await this.pullAllDecksInBatches();
        const metaRes = await fetch('/api/sync?action=pullAll&since=' + encodeURIComponent(new Date().toISOString()), { cache: 'no-store' }).catch(() => null);
        const metaJson = metaRes && metaRes.ok ? await metaRes.json().catch(() => null) : null;
        return {
          decks,
          playlists: metaJson?.data?.playlists || [],
          preferences: metaJson?.data?.preferences || null,
          activeSession: metaJson?.data?.activeSession || null,
          upToDate: false,
          isDelta: false,
          latestTimestamp: metaJson?.latestTimestamp || new Date().toISOString(),
          totalDecks: decks.length,
          totalCards,
          isEmpty: decks.length === 0,
        };
      } catch (batchErr) {
        console.error('Failed batched full pull, trying fallback:', batchErr);
      }
    }

    try {
      const url = `/api/sync?action=pullAll${since ? `&since=${encodeURIComponent(since)}` : ''}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        console.warn('Failed to pull from /api/sync, trying /api/neon/decks:', res.statusText);
        const neonRes = await fetch('/api/neon/decks', { cache: 'no-store' });
        if (!neonRes.ok) {
          console.error('Failed to pull from PostgreSQL API:', neonRes.statusText);
          return null;
        }
        const neonData = await neonRes.json();
        const rawDecks = neonData.decks || [];
        const rawCards = neonData.cards || [];
        const cardsByDeck = new Map<string, Flashcard[]>();
        for (const raw of rawCards) {
          if (!raw.front?.trim() && !raw.back?.trim()) continue;
          const card: Flashcard = {
            id: raw.id,
            deckId: raw.deck_id,
            front: raw.front,
            back: raw.back,
            rationale: raw.rationale || '',
            options: Array.isArray(raw.options) ? raw.options : undefined,
            tags: Array.isArray(raw.tags) ? raw.tags : [],
            ndleSubject: raw.ndle_subject || undefined,
            difficulty: raw.difficulty || undefined,
            leitnerBox: raw.leitner_box || 1,
            userNotes: raw.user_notes || '',
            sm2: raw.sm2 || {
              interval: 0,
              easeFactor: 2.5,
              repetitions: 0,
              dueDate: new Date().toISOString(),
            },
            lastReviewedAt: raw.last_reviewed_at || null,
            createdAt: raw.created_at,
            updatedAt: raw.updated_at,
          };
          const list = cardsByDeck.get(raw.deck_id) || [];
          list.push(card);
          cardsByDeck.set(raw.deck_id, list);
        }

        const decks: Deck[] = rawDecks.map((raw: any) => {
          const cards = cardsByDeck.get(raw.id) || [];
          return {
            id: raw.id,
            title: raw.title,
            description: raw.description || '',
            category: raw.category || 'Clinical Nutrition',
            icon: raw.icon || '🥑',
            color: raw.color || '#7FA98B',
            tags: Array.isArray(raw.tags) ? raw.tags : [],
            cards,
            stats: computeDeckStats(cards),
            createdAt: raw.created_at,
            updatedAt: raw.updated_at,
          };
        });

        return {
          decks,
          playlists: [],
          isEmpty: decks.length === 0,
        };
      }

      const json = await res.json();
      if (!json.ok) {
        return null;
      }

      // Fast-path: client is already up-to-date! (< 200 bytes transferred)
      if (json.upToDate) {
        const rawSession = json.data?.activeSession;
        return {
          decks: [],
          playlists: [],
          preferences: json.data?.preferences || null,
          activeSession: rawSession ? {
            id: rawSession.id,
            deckId: rawSession.deck_id,
            deckTitle: rawSession.deck_title,
            mode: rawSession.mode,
            currentIndex: rawSession.current_index,
            isCompleted: rawSession.is_completed,
            timerDurationSeconds: rawSession.timer_duration_seconds,
            cardsQueue: Array.isArray(rawSession.cards_queue) ? rawSession.cards_queue : [],
            results: Array.isArray(rawSession.results) ? rawSession.results : [],
            startTime: Number(rawSession.start_time) || Date.now(),
            updatedAt: rawSession.updated_at,
          } : null,
          upToDate: true,
          latestTimestamp: json.latestTimestamp,
          totalDecks: json.totalDecks,
          totalCards: json.totalCards,
          isEmpty: false,
        };
      }

      if (!json.data) {
        return null;
      }

      const { decks: rawDecks = [], cards: rawCards = [], playlists: rawPlaylists = [] } = json.data;

      // Group cards by deckId
      const cardsByDeck = new Map<string, Flashcard[]>();
      for (const raw of rawCards) {
        if (!raw.front?.trim() && !raw.back?.trim()) {
          continue;
        }

        const card: Flashcard = {
          id: raw.id,
          deckId: raw.deck_id,
          front: raw.front,
          back: raw.back,
          rationale: raw.rationale || '',
          options: Array.isArray(raw.options) ? raw.options : undefined,
          tags: Array.isArray(raw.tags) ? raw.tags : [],
          ndleSubject: raw.ndle_subject || undefined,
          nmatSubject: raw.nmat_subject || undefined,
          practiceAreaId: raw.practice_area_id || undefined,
          unassigned: raw.unassigned === true ? true : undefined,
          difficulty: raw.difficulty || undefined,
          leitnerBox: raw.leitner_box || 1,
          userNotes: raw.user_notes || '',
          sm2: raw.sm2 || {
            interval: 0,
            easeFactor: 2.5,
            repetitions: 0,
            dueDate: new Date().toISOString(),
          },
          lastReviewedAt: raw.last_reviewed_at || null,
          createdAt: raw.created_at,
          updatedAt: raw.updated_at,
        };

        const list = cardsByDeck.get(raw.deck_id) || [];
        list.push(card);
        cardsByDeck.set(raw.deck_id, list);
      }

      // Build Deck list
      const decks: Deck[] = rawDecks.map((raw: any) => {
        const cards = cardsByDeck.get(raw.id) || [];
        const cleanDescription =
          cards.length === 0 && /with \d+ cards/i.test(raw.description || '')
            ? 'No flashcards added to this deck yet.'
            : raw.description || '';

        const resolvedTrack = (raw.track || (Array.isArray(raw.tags) && raw.tags.includes('track:nmat') ? 'NMAT' : 'NDLE')) as any;
        return {
          id: raw.id,
          title: raw.title,
          description: cleanDescription,
          category: raw.category || (resolvedTrack === 'NMAT' ? 'Verbal' : 'Clinical Nutrition'),
          icon: raw.icon || (resolvedTrack === 'NMAT' ? 'Calculator' : '🥑'),
          color: raw.color || '#7FA98B',
          tags: Array.isArray(raw.tags) ? raw.tags : [],
          track: resolvedTrack,
          cards,
          stats: computeDeckStats(cards),
          createdAt: raw.created_at,
          updatedAt: raw.updated_at,
        };
      });

      // Build Playlist list
      const playlists: DeckPlaylist[] = rawPlaylists.map((raw: any) => ({
        id: raw.id,
        title: raw.title,
        description: raw.description || '',
        deckIds: Array.isArray(raw.deck_ids) ? raw.deck_ids : [],
        color: raw.color || '#7FA98B',
        icon: raw.icon || '🎵',
        track: raw.track || undefined,
        createdAt: raw.created_at,
        updatedAt: raw.updated_at,
      }));

      const rawSession = json.data.activeSession;
      return {
        decks,
        playlists,
        preferences: json.data.preferences || null,
        activeSession: rawSession ? {
          id: rawSession.id,
          deckId: rawSession.deck_id,
          deckTitle: rawSession.deck_title,
          mode: rawSession.mode,
          currentIndex: rawSession.current_index,
          isCompleted: rawSession.is_completed,
          timerDurationSeconds: rawSession.timer_duration_seconds,
          cardsQueue: Array.isArray(rawSession.cards_queue) ? rawSession.cards_queue : [],
          results: Array.isArray(rawSession.results) ? rawSession.results : [],
          startTime: Number(rawSession.start_time) || Date.now(),
          updatedAt: rawSession.updated_at,
        } : null,
        upToDate: false,
        isDelta: Boolean(json.isDelta),
        latestTimestamp: json.latestTimestamp,
        totalDecks: json.totalDecks,
        totalCards: json.totalCards,
        isEmpty: decks.length === 0,
      };
    } catch (err) {
      console.error('[SyncService] Error in pullFromCloud:', err);
      return null;
    }
  }

  /**
   * Pushes a single deck (and its cards) to PostgreSQL.
   */
  async pushDeckToCloud(deck: Deck): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch('/api/neon/decks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(deck),
      });
      if (res.ok) {
        return { ok: true };
      }
    } catch {}

    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pushDeck',
          payload: { deck },
        }),
      });
      const data = await res.json();
      return { ok: Boolean(data.ok), error: data.error };
    } catch (err: any) {
      return { ok: false, error: err.message };
    }
  }

  /**
   * Updates Leitner Box and SM2 Spaced Repetition stats for a reviewed card.
   */
  async syncCardReview(deckId: string, card: Flashcard): Promise<boolean> {
    try {
      const res = await fetch('/api/neon/decks', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deckId, card }),
      });
      if (res.ok) {
        return true;
      }
    } catch {}

    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'syncCardReview',
          payload: { deckId, card },
        }),
      });
      const data = await res.json();
      return Boolean(data.ok);
    } catch {
      return false;
    }
  }

  /**
   * Pushes playlist updates to PostgreSQL.
   */
  async pushPlaylistsToCloud(playlists: DeckPlaylist[]): Promise<boolean> {
    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pushPlaylists',
          payload: { playlists },
        }),
      });
      const data = await res.json();
      return Boolean(data.ok);
    } catch {
      return false;
    }
  }

  /**
   * Deletes a deck from PostgreSQL.
   */
  async deleteDeckFromCloud(deckId: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/neon/decks?id=${encodeURIComponent(deckId)}`, {
        method: 'DELETE',
      });
      if (res.ok) return true;
    } catch {}

    try {
      const res = await fetch(`/api/sync?action=deleteDeck&id=${encodeURIComponent(deckId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      return Boolean(data.ok);
    } catch {
      return false;
    }
  }

  /**
   * Deletes a playlist from PostgreSQL.
   */
  async deletePlaylistFromCloud(playlistId: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/sync?action=deletePlaylist&id=${encodeURIComponent(playlistId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      return Boolean(data.ok);
    } catch {
      return false;
    }
  }

  /**
   * Pulls user preferences from PostgreSQL.
   * Uses lightweight < 1 KB dedicated query.
   */
  async pullPreferences(): Promise<UserPreferences | null> {
    try {
      const res = await fetch('/api/sync?action=pullPreferences', { cache: 'no-store' });
      if (!res.ok) return null;
      const json = await res.json();
      return json?.preferences || null;
    } catch {
      return null;
    }
  }

  /**
   * Pushes user preferences to PostgreSQL.
   */
  async pushPreferences(preferences: UserPreferences): Promise<boolean> {
    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pushPreferences',
          payload: { preferences },
        }),
      });
      const data = await res.json();
      return Boolean(data.ok);
    } catch {
      return false;
    }
  }

  /**
   * Saves study session progress checkpoint.
   */
  async saveSessionCheckpoint(session: StudySessionState): Promise<boolean> {
    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'saveSession',
          payload: { session },
        }),
      });
      const data = await res.json();
      return Boolean(data.ok);
    } catch {
      return false;
    }
  }

  /**
   * Fetches active study session from PostgreSQL.
   * Uses lightweight < 1 KB dedicated query.
   */
  async fetchActiveSession(): Promise<StudySessionState | null> {
    try {
      const res = await fetch('/api/sync?action=pullActiveSession', { cache: 'no-store' });
      if (!res.ok) return null;
      const json = await res.json();
      const raw = json?.activeSession;
      if (!raw) return null;

      return {
        id: raw.id,
        deckId: raw.deck_id,
        deckTitle: raw.deck_title,
        mode: raw.mode,
        currentIndex: raw.current_index,
        isCompleted: raw.is_completed,
        timerDurationSeconds: raw.timer_duration_seconds,
        cardsQueue: Array.isArray(raw.cards_queue) ? raw.cards_queue : [],
        results: Array.isArray(raw.results) ? raw.results : [],
        startTime: Number(raw.start_time) || Date.now(),
        updatedAt: raw.updated_at,
      };
    } catch {
      return null;
    }
  }

  /**
   * Marks study session as completed.
   */
  async completeStudySession(sessionId: string): Promise<boolean> {
    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'completeSession',
          payload: { sessionId },
        }),
      });
      const data = await res.json();
      return Boolean(data.ok);
    } catch {
      return false;
    }
  }

  /**
   * Pushes a batch of study logs to PostgreSQL.
   */
  async pushStudyLogs(logs: StudyLogEntry[]): Promise<boolean> {
    if (!logs || logs.length === 0) return true;
    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pushStudyLogs',
          payload: { logs },
        }),
      });
      const data = await res.json();
      return Boolean(data.ok);
    } catch {
      return false;
    }
  }

  async flushStudyLogs(): Promise<void> {
    if (this.logFlushTimeout) {
      clearTimeout(this.logFlushTimeout);
      this.logFlushTimeout = null;
    }
    if (this.pendingStudyLogs.length === 0) return;

    const toFlush = [...this.pendingStudyLogs];
    this.pendingStudyLogs = [];
    await this.pushStudyLogs(toFlush);
  }

  queueStudyLog(log: StudyLogEntry): boolean {
    this.pendingStudyLogs.push(log);
    if (!this.logFlushTimeout) {
      this.logFlushTimeout = setTimeout(() => {
        this.flushStudyLogs().catch(console.error);
      }, 2000);
    }
    return true;
  }

  async pushStudyLog(log: StudyLogEntry): Promise<boolean> {
    return this.queueStudyLog(log);
  }

  async migrateLocalToCloud(
    decks: Deck[],
    playlists: DeckPlaylist[]
  ): Promise<{ success: boolean; decksUploaded: number }> {
    let uploaded = 0;
    for (const deck of decks) {
      const res = await this.pushDeckToCloud(deck);
      if (res.ok) uploaded++;
    }
    if (playlists.length > 0) {
      await this.pushPlaylistsToCloud(playlists);
    }
    return { success: true, decksUploaded: uploaded };
  }

  /**
   * Pulls study logs from PostgreSQL.
   */
  async pullStudyLogs(since?: string): Promise<StudyLogEntry[]> {
    try {
      const url = `/api/sync?action=pullLogs${since ? `&since=${encodeURIComponent(since)}` : ''}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return [];
      const json = await res.json();
      const rows = json.logs || [];

      return rows.map((r: any) => ({
        id: r.id,
        cardId: r.card_id,
        deckId: r.deck_id,
        mode: r.mode,
        rating: r.rating,
        userAnswer: r.user_answer,
        isCorrect: r.is_correct,
        timeSpentSeconds: r.time_spent_seconds,
        verdict: r.verdict,
        createdAt: r.created_at,
      }));
    } catch {
      return [];
    }
  }
}

export const syncService = new SyncService();
