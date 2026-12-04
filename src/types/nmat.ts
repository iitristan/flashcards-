export type NMATPart = 'Part 1: General Aptitude' | 'Part 2: Special Areas';

export type NMATSubject =
  | 'Verbal'
  | 'Inductive Reasoning'
  | 'Quantitative'
  | 'Perceptual Acuity'
  | 'Biology'
  | 'Physics'
  | 'Social Science'
  | 'Chemistry';

export type NMATSubjectCode =
  | 'VERB'
  | 'INDUC'
  | 'QUANT'
  | 'PERC'
  | 'BIO'
  | 'PHYS'
  | 'SOCSCI'
  | 'CHEM';

export interface NMATSubjectConfig {
  name: NMATSubject;
  part: NMATPart;
  code: NMATSubjectCode;
  testLabel: string;
  shortTitle: string;
  description: string;
  color: string;
  badgeBg: string;
  icon: string;
  emoji: string;
}

export const NMAT_SUBJECT_CONFIGS: Record<NMATSubject, NMATSubjectConfig> = {
  'Verbal': {
    name: 'Verbal',
    part: 'Part 1: General Aptitude',
    code: 'VERB',
    testLabel: 'TEST A. VERBAL',
    shortTitle: 'Verbal',
    description: 'Reading comprehension, analogies, critical reasoning, and vocabulary in scientific contexts.',
    color: '#8b5cf6',
    badgeBg: 'rgba(139, 92, 246, 0.1)',
    icon: 'BookOpen',
    emoji: '📖',
  },
  'Inductive Reasoning': {
    name: 'Inductive Reasoning',
    part: 'Part 1: General Aptitude',
    code: 'INDUC',
    testLabel: 'TEST B. INDUCTIVE REASONING',
    shortTitle: 'Inductive Reasoning',
    description: 'Figure series, number series, letter sequences, and pattern identification.',
    color: '#0d9488',
    badgeBg: 'rgba(13, 148, 136, 0.1)',
    icon: 'Brain',
    emoji: '🧩',
  },
  'Quantitative': {
    name: 'Quantitative',
    part: 'Part 1: General Aptitude',
    code: 'QUANT',
    testLabel: 'TEST C. QUANTITATIVE',
    shortTitle: 'Quantitative',
    description: 'Fundamental mathematical operations, algebraic equations, geometry, and data interpretation.',
    color: '#0b63c5',
    badgeBg: 'rgba(11, 99, 197, 0.1)',
    icon: 'Calculator',
    emoji: '🔢',
  },
  'Perceptual Acuity': {
    name: 'Perceptual Acuity',
    part: 'Part 1: General Aptitude',
    code: 'PERC',
    testLabel: 'TEST D. PERCEPTUAL ACUITY',
    shortTitle: 'Perceptual Acuity',
    description: 'Hidden figures, mirror images, identical figures, and visual observation.',
    color: '#e11d48',
    badgeBg: 'rgba(225, 29, 72, 0.1)',
    icon: 'Eye',
    emoji: '👁️',
  },
  'Biology': {
    name: 'Biology',
    part: 'Part 2: Special Areas',
    code: 'BIO',
    testLabel: 'TEST E. BIOLOGY',
    shortTitle: 'Biology',
    description: 'Cell biology, molecular genetics, human physiology, histology, ecology, and plant biology.',
    color: '#10b981',
    badgeBg: 'rgba(16, 185, 129, 0.1)',
    icon: 'Dna',
    emoji: '🧬',
  },
  'Physics': {
    name: 'Physics',
    part: 'Part 2: Special Areas',
    code: 'PHYS',
    testLabel: 'TEST F. PHYSICS',
    shortTitle: 'Physics',
    description: 'Classical mechanics, kinematics, thermodynamics, optics, nuclear physics, and electromagnetism.',
    color: '#f59e0b',
    badgeBg: 'rgba(245, 158, 11, 0.1)',
    icon: 'Zap',
    emoji: '⚡',
  },
  'Social Science': {
    name: 'Social Science',
    part: 'Part 2: Special Areas',
    code: 'SOCSCI',
    testLabel: 'TEST H. SOCIAL SCIENCE',
    shortTitle: 'Social Science',
    description: 'Psychology, developmental theories, sociology, anthropology, and behavioral health.',
    color: '#6366f1',
    badgeBg: 'rgba(99, 102, 241, 0.1)',
    icon: 'Users',
    emoji: '👥',
  },
  'Chemistry': {
    name: 'Chemistry',
    part: 'Part 2: Special Areas',
    code: 'CHEM',
    testLabel: 'TEST G. CHEMISTRY',
    shortTitle: 'Chemistry',
    description: 'General chemistry, stoichiometry, thermodynamics, organic chemistry mechanisms, and biochemistry.',
    color: '#ec4899',
    badgeBg: 'rgba(236, 72, 153, 0.1)',
    icon: 'FlaskConical',
    emoji: '🧪',
  },
};

export const NMAT_SUBJECT_LIST: NMATSubject[] = [
  'Verbal',
  'Inductive Reasoning',
  'Quantitative',
  'Perceptual Acuity',
  'Biology',
  'Physics',
  'Social Science',
  'Chemistry',
];

export const NMAT_TARGET_PERCENTILE = 90;
export const NMAT_VOLUME_TARGET = 30;

export interface NMATSubjectPerformance {
  subject: NMATSubject;
  part: NMATPart;
  code: NMATSubjectCode;
  totalAttempts: number;
  correctAttempts: number;
  accuracy: number;
  estimatedPercentile: number;
  confidenceIndex: number;
  volumeFactor: number;
  consistencyFactor: number;
  recencyFactor: number;
  currentStreak: number;
  flipCount: number;
  lastAttemptDate: string | null;
  statusBadge: {
    label: string;
    emoji: string;
    variant: 'success' | 'warning' | 'danger' | 'neutral';
  };
}

export interface NMATReadinessReport {
  estimatedPercentile: number;
  targetPercentile: number;
  part1AptitudeAccuracy: number;
  part2ScienceAccuracy: number;
  overallAccuracy: number;
  totalAttempts: number;
  totalCorrect: number;
  totalCardsTracked: number;
  overallConfidenceIndex: number;
  status: 'ready' | 'approaching' | 'needs_reinforcement' | 'gathering_data';
  statusLabel: string;
  statusEmoji: string;
  statusDescription: string;
  weakestSubjects: NMATSubject[];
  subjectBreakdown: Record<NMATSubject, NMATSubjectPerformance>;
  generatedAt: string;
}

export function isNmatDeck(deck?: { track?: string; tags?: string[] } | null): boolean {
  if (!deck) return false;
  return deck.track === 'NMAT' || (Array.isArray(deck.tags) && deck.tags.includes('track:nmat'));
}

export function isNmatSubjectName(value?: string | null): value is NMATSubject {
  if (!value) return false;
  return Object.prototype.hasOwnProperty.call(NMAT_SUBJECT_CONFIGS, value);
}

export function inferNmatSubjectFromText(
  text: string,
  fallback: NMATSubject = 'Verbal'
): NMATSubject {
  const lower = (text || '').toLowerCase();
  if (!lower) return fallback;

  if (/\b(inductive|figure series|number series|letter series|pattern)\b/i.test(lower)) {
    return 'Inductive Reasoning';
  }
  if (/\b(perceptual|hidden figure|mirror image|identical|spatial)\b/i.test(lower)) {
    return 'Perceptual Acuity';
  }
  if (/\b(quant|algebra|geometry|equation|probability|calculus|trigonometry|math|arithmetic|ratio)\b/i.test(lower)) {
    return 'Quantitative';
  }
  if (/\b(verbal|analogy|analogies|comprehension|vocabulary|reading|synonym|antonym|grammar)\b/i.test(lower)) {
    return 'Verbal';
  }
  if (/\b(biology|cell|dna|rna|genetics|mitosis|meiosis|anatomy|physiology|ecology|botany|histology|enzyme)\b/i.test(lower)) {
    return 'Biology';
  }
  if (/\b(physics|kinematics|mechanics|force|velocity|thermodynamics|optics|circuit|magnetic|waves|nuclear)\b/i.test(lower)) {
    return 'Physics';
  }
  if (/\b(social science|psychology|sociology|anthropology|freud|piaget|erikson|behavior|cognitive)\b/i.test(lower)) {
    return 'Social Science';
  }
  if (/\b(chemistry|stoichiometry|molarity|organic|alkane|acid|base|ph|titration|orbital|periodic|bond)\b/i.test(lower)) {
    return 'Chemistry';
  }

  return fallback;
}
