export interface GeneratedFlashcard {
  front: string;
  back: string;
}

export interface GenerateCardsRequest {
  topic?: string;
  rawText?: string;
  fileContent?: string;
  count?: number;
  track?: 'NDLE' | 'NMAT';
}

export interface GenerateCardsResponse {
  cards: GeneratedFlashcard[];
}

export interface GenerateCardsError {
  error: string;
}

export interface MCExplanationRequest {
  question: string;
  userAnswer: string;
  correctAnswer: string;
  allOptions?: string[];
  rationale?: string;
  studentReasoning?: string;
  track?: 'NDLE' | 'NMAT';
  subject?: string;
  apiKey?: string;
  cacheOnly?: boolean;
}

export interface ExplanationSource {
  title: string;
  relevance?: string;
  url?: string;
  pmid?: string;
  doi?: string;
}

export interface MCExplanationResponse {
  searchOverview?: string;
  whyRight: string;
  whyWrongChoices?: string;
  keyDifference?: string;
  boardTip?: string;
  sources?: ExplanationSource[];
  isAiPowered?: boolean;
  modelUsed?: string;
  generationTimeMs?: number;
  unavailable?: boolean;
  error?: string;
  authorRationale?: string;
}


