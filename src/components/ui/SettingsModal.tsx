'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { X, Palette, Volume2, VolumeX, Clock, RotateCcw, Sparkles, GraduationCap } from 'lucide-react';
import { ThemeType, UserPreferences, CardDesign } from '@/types';
import { soundEffects } from '@/lib/soundEffects';
import { toast } from 'sonner';

interface SettingsModalProps {
  preferences: UserPreferences;
  onUpdatePreferences: (updates: Partial<UserPreferences>) => void;
  onResetDecks: () => Promise<void>;
  onClose: () => void;
}

const THEMES: { id: ThemeType; label: string; emoji: string; color: string; desc: string }[] = [
  { id: 'matcha', label: 'Clinical Teal', emoji: '🩺', color: '#0F766E', desc: 'Sleek medical teal & slate' },
  { id: 'strawberry', label: 'Sweet Berry', emoji: '🍓', color: '#E11D48', desc: 'Cozy strawberry pink & rose' },
  { id: 'navy', label: 'Academic Navy', emoji: '🏛️', color: '#1E40AF', desc: 'University navy & crisp slate' },
  { id: 'dark', label: 'Night Study', emoji: '🌙', color: '#1E293B', desc: 'Dark focus workspace' },
];

const CARD_DESIGNS: { id: CardDesign; label: string; desc: string }[] = [
  { id: 'modern', label: 'Modern Rounded', desc: 'Rounded aesthetic with smooth shadows' },
  { id: 'classic', label: 'Classic Journal', desc: 'Structured academic layout with subtle border' },
  { id: 'compact', label: 'High Density', desc: 'Optimized spacing for rapid review' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  preferences,
  onUpdatePreferences,
  onResetDecks,
  onClose
}) => {
  const handleThemeChange = (theme: ThemeType) => {
    onUpdatePreferences({ theme });
    soundEffects.playFlip();
  };

  const handleTimerChange = (seconds: number) => {
    onUpdatePreferences({ timerDuration: seconds });
    soundEffects.playFlip();
  };

  const handleToggleSound = () => {
    const nextVal = !preferences.soundEnabled;
    onUpdatePreferences({ soundEnabled: nextVal });
    if (nextVal) {
      setTimeout(() => soundEffects.playCorrect(), 50);
    }
  };

  const handleReset = async () => {
    if (window.confirm('Reset all decks back to the original sample Nutrition & Dietetics board reviewer cards?')) {
      await onResetDecks();
      toast.success('Decks reset to original sample sets!');
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 overflow-y-auto">
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="w-full max-w-lg rounded-3xl bg-[var(--bg-surface)] border-2 border-[var(--border-color)] shadow-[var(--modal-shadow)] overflow-hidden my-8"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center text-lg">
              ⚙️
            </div>
            <div>
              <h2 id="settings-title" className="text-lg font-black text-[var(--text-main)]">
                Preferences & Themes
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Customize your cozy Nutriboard study space
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Close preferences modal"
            className="p-2 rounded-2xl text-[var(--text-subtle)] hover:text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Settings Body */}
        <div className="p-6 space-y-6 max-h-[70vh] overflow-y-auto">
          {/* Theme Switcher */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-main)] uppercase tracking-wider">
              <Palette className="w-4 h-4 text-[var(--primary)]" />
              <span>Aesthetic Theme Palette</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {THEMES.map((th) => {
                const isSelected = preferences.theme === th.id;
                return (
                  <button
                    key={th.id}
                    onClick={() => handleThemeChange(th.id)}
                    aria-pressed={isSelected}
                    aria-label={`Select ${th.label} theme`}
                    className={`p-3 rounded-2xl border-2 transition-all flex items-center gap-3 text-left ${
                      isSelected
                        ? 'border-[var(--primary)] bg-[var(--bg-surface-subtle)] ring-2 ring-[var(--primary)]/20 shadow-xs'
                        : 'border-[var(--border-color)] hover:border-[var(--primary)]/50'
                    }`}
                  >
                    <div
                      className="w-8 h-8 rounded-xl flex items-center justify-center text-base shadow-xs flex-shrink-0"
                      style={{ backgroundColor: th.color, color: '#fff' }}
                    >
                      {th.emoji}
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="font-extrabold text-xs text-[var(--text-main)] block truncate">
                        {th.label}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)] block truncate">
                        {th.desc}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Default Exam Track (NDLE vs NMAT) */}
          <div className="space-y-3 pt-4 border-t border-[var(--border-subtle)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-main)] uppercase tracking-wider">
                <GraduationCap className="w-4 h-4 text-[var(--primary)]" />
                <span>Default Review Mode</span>
              </div>
              <span className="text-[10px] font-bold text-[var(--text-muted)]">
                {preferences.examTrack === 'NMAT' ? '🩺 NMAT Mode' : '🥗 NDLE Mode'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onUpdatePreferences({ examTrack: 'NDLE' });
                  soundEffects.playFlip();
                }}
                className={`p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                  (preferences.examTrack || 'NDLE') === 'NDLE'
                    ? 'border-emerald-600 bg-emerald-500/10 ring-2 ring-emerald-500/20 shadow-xs'
                    : 'border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="text-base">🥗</span>
                  <span className="font-extrabold text-xs text-[var(--text-main)]">NDLE Mode</span>
                </div>
                <span className="text-[10px] text-[var(--text-muted)] block mt-1">
                  Nutritionist-Dietitian Licensure Examination Review
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onUpdatePreferences({ examTrack: 'NMAT' });
                  soundEffects.playFlip();
                }}
                className={`p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                  preferences.examTrack === 'NMAT'
                    ? 'border-sky-600 bg-sky-500/10 ring-2 ring-sky-500/20 shadow-xs'
                    : 'border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="text-base">🩺</span>
                  <span className="font-extrabold text-xs text-[var(--text-main)]">NMAT Mode</span>
                </div>
                <span className="text-[10px] text-[var(--text-muted)] block mt-1">
                  National Medical Admission Test & CEM Simulation
                </span>
              </button>
            </div>
          </div>


          {/* Card Design Customization */}
          <div className="space-y-3 pt-4 border-t border-[var(--border-subtle)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-main)] uppercase tracking-wider">
                <Palette className="w-4 h-4 text-[var(--primary)]" />
                <span>Card Design Layout</span>
              </div>
              <span className="text-[10px] font-bold text-[var(--text-muted)]">
                {CARD_DESIGNS.find(d => d.id === (preferences.cardDesign || 'modern'))?.label}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {CARD_DESIGNS.map((des) => {
                const isSelected = (preferences.cardDesign || 'modern') === des.id;
                return (
                  <button
                    key={des.id}
                    onClick={() => onUpdatePreferences({ cardDesign: des.id })}
                    aria-pressed={isSelected}
                    className={`p-2.5 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'border-[var(--primary)] bg-[var(--primary-light)] ring-2 ring-[var(--primary)]/20 shadow-xs'
                        : 'border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)]'
                    }`}
                  >
                    <div className="font-extrabold text-xs text-[var(--text-main)] leading-tight">
                      {des.label}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] line-clamp-2 mt-0.5">
                      {des.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Timer Duration */}
          <div className="space-y-3 pt-4 border-t border-[var(--border-subtle)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-main)] uppercase tracking-wider">
                <Clock className="w-4 h-4 text-[var(--primary)]" />
                <span>Time-Pressure Countdown</span>
              </div>
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                {preferences.timerDuration === 0 ? 'Disabled' : `${preferences.timerDuration}s per card`}
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {[
                { label: 'Off', val: 0 },
                { label: '10s', val: 10 },
                { label: '15s', val: 15 },
                { label: '20s', val: 20 },
                { label: '25s', val: 25 },
                { label: '30s', val: 30 },
              ].map((opt) => (
                <button
                  key={opt.val}
                  onClick={() => handleTimerChange(opt.val)}
                  className={`py-2.5 rounded-2xl border-2 text-xs font-bold transition-all ${
                    preferences.timerDuration === opt.val
                      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)]'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Sound Effects */}
          <div className="flex items-center justify-between p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)]">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[var(--bg-surface)] text-[var(--primary)] flex items-center justify-center">
                {preferences.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </div>
              <div>
                <span className="font-bold text-xs text-[var(--text-main)] block">
                  Sound Effects
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Chimes, card swooshes, and victory audio
                </span>
              </div>
            </div>

            <button
              onClick={handleToggleSound}
              className={`w-12 h-6 rounded-full transition-colors relative p-0.5 ${
                preferences.soundEnabled ? 'bg-[var(--primary)]' : 'bg-gray-300 dark:bg-gray-700'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  preferences.soundEnabled ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Daily Goal */}
          <div className="space-y-2">
            <div className="flex justify-between text-xs font-bold text-[var(--text-main)]">
              <span>Daily Study Goal</span>
              <span className="text-[var(--primary)]">{preferences.dailyGoal} cards / day</span>
            </div>
            <input
              type="range"
              min={5}
              max={50}
              step={5}
              value={preferences.dailyGoal}
              onChange={(e) => onUpdatePreferences({ dailyGoal: Number(e.target.value) })}
              className="w-full accent-[var(--primary)]"
            />
          </div>

          {/* NMAT Target Percentile */}
          <div className="space-y-2 p-3.5 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)]">
            <div className="flex justify-between text-xs font-bold text-[var(--text-main)]">
              <span>Target NMAT Percentile</span>
              <span className="text-sky-600 dark:text-sky-400">{preferences.nmatTargetPercentile ?? 90}th+ Percentile</span>
            </div>
            <input
              type="range"
              min={70}
              max={99}
              step={1}
              value={preferences.nmatTargetPercentile ?? 90}
              onChange={(e) => onUpdatePreferences({ nmatTargetPercentile: Number(e.target.value) })}
              className="w-full accent-sky-600"
            />
            <p className="text-[10px] text-[var(--text-muted)]">
              Sets your target benchmark on the NMAT Readiness dashboard (default: 90th percentile).
            </p>
          </div>

          {/* Gemini AI Key Setting */}
          <div className="space-y-1.5 p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)]">
            <div className="flex items-center justify-between text-xs font-bold text-[var(--text-main)]">
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[var(--primary)]" />
                <span>Google Gemini AI Key (Optional)</span>
              </span>
              <span className="text-[10px] text-[var(--text-subtle)]">Free at aistudio.google.com</span>
            </div>
            <input
              type="password"
              value={preferences.geminiApiKey || ''}
              onChange={(e) => onUpdatePreferences({ geminiApiKey: e.target.value.trim() })}
              placeholder="Paste AI Studio key for live factual explanations..."
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs text-[var(--text-main)] outline-none focus:border-[var(--primary)] font-mono"
            />
            <p className="text-[10px] text-[var(--text-muted)]">
              Powers live step-by-step rationales for NDLE clinical cases and NMAT science &amp; aptitude items.
            </p>
          </div>

          {/* Reset sample decks */}
          <div className="pt-4 border-t border-[var(--border-subtle)]">
            <button
              onClick={handleReset}
              className="w-full py-3 rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 text-xs font-bold hover:bg-rose-100 transition-colors flex items-center justify-center gap-2"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset to Default Board Exam Decks</span>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-6 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/30">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-subtle)]">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>Nutriboard v1.0.0</span>
          </div>

          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-bold shadow-sm transition-colors"
          >
            Done
          </button>
        </div>
      </motion.div>
    </div>
  );
};
