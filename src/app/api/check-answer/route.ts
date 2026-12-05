import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { getCachedAnswerGrade, setCachedAnswerGrade } from '@/lib/services/aiExplanationCache';
import { AIGradeResponse } from '@/types';

interface GradeRequestBody {
  question: string;
  targetAnswer: string;
  userAnswer: string;
  rationale?: string;
  track?: 'NDLE' | 'NMAT';
  subject?: string;
  apiKey?: string;
}

function evaluateHeuristics(userAnswer: string, targetAnswer: string, rationale: string = ''): AIGradeResponse {
  // Normalize strings while preserving decimal numbers (e.g. 3.4g) and equating "3.4 g" with "3.4g"
  const cleanNumberUnits = (str: string) => {
    return str
      .trim()
      .toLowerCase()
      .replace(/(\d+(?:\.\d+)?)\s*([a-z%]+)/g, '$1$2')
      .replace(/[^a-z0-9\s\.]/g, '')
      .replace(/(?<!\d)\.|\.(?!\d)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const normUser = cleanNumberUnits(userAnswer);
  const normTarget = cleanNumberUnits(targetAnswer);

  if (!normUser) {
    return {
      verdict: 'incorrect',
      score: 0,
      feedback: 'No answer was provided.',
      rationale: rationale || 'Please review the standard definition.',
      suggestedAnswer: targetAnswer
    };
  }

  // Exact match or compact match (ignoring whitespace around units)
  const compactUser = normUser.replace(/\s+/g, '');
  const compactTarget = normTarget.replace(/\s+/g, '');

  if (normUser === normTarget || (compactUser && compactUser === compactTarget)) {
    return {
      verdict: 'correct',
      score: 100,
      feedback: 'Spot on! Exactly right.',
      rationale: rationale || 'Accurate board exam terminology.',
      suggestedAnswer: targetAnswer
    };
  }

  // Check substring / token inclusion (include numbers, decimals, and words)
  const userWords = normUser.split(/\s+/).filter(w => w.length > 1 || /\d/.test(w));
  const targetWords = normTarget.split(/\s+/).filter(w => w.length > 1 || /\d/.test(w));

  let matchCount = 0;
  for (const word of targetWords) {
    if (userWords.includes(word) || normUser.includes(word)) {
      matchCount++;
    }
  }

  const matchRatio = targetWords.length > 0 ? matchCount / targetWords.length : 0;

  if (
    matchRatio >= 0.75 ||
    (compactTarget && compactUser && (compactTarget.includes(compactUser) || compactUser.includes(compactTarget)))
  ) {
    return {
      verdict: 'correct',
      score: 90,
      feedback: 'Great job! Your answer captures the core concept.',
      rationale: rationale || 'Concept matches exam criteria.',
      suggestedAnswer: targetAnswer
    };
  } else if (matchRatio >= 0.35) {
    return {
      verdict: 'partially_correct',
      score: 60,
      feedback: 'Partially correct. You mentioned some key elements, but missed key specifics.',
      rationale: rationale || 'Compare your response with the complete definition.',
      suggestedAnswer: targetAnswer
    };
  } else {
    return {
      verdict: 'incorrect',
      score: 20,
      feedback: 'Not quite. Take a moment to review the key concept below.',
      rationale: rationale || 'Review the correct answer and detailed rationale.',
      suggestedAnswer: targetAnswer
    };
  }
}

export async function POST(req: NextRequest) {
  try {
    const body: GradeRequestBody = await req.json();
    const {
      question,
      targetAnswer,
      userAnswer,
      rationale = '',
      track = 'NDLE',
      subject = '',
      apiKey: clientApiKey
    } = body;

    if (!question || !targetAnswer) {
      return NextResponse.json(
        { error: 'Missing question or targetAnswer parameters' },
        { status: 400 }
      );
    }

    // 0. Check database / memory cache first (instant response, zero API quota)
    const cachedGrade = await getCachedAnswerGrade(question, userAnswer || '');
    if (cachedGrade) {
      return NextResponse.json({
        ...cachedGrade,
        isAiPowered: true,
        note: 'Evaluated instantly from database cache.'
      });
    }

    const apiKey =
      clientApiKey ||
      req.headers.get('x-gemini-key') ||
      process.env.ADMIN_GEMINI_API_KEY ||
      process.env.ADMIN_AI_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.NEXT_PUBLIC_GEMINI_API_KEY;

    // Fallback to intelligent semantic heuristics if API key is not configured
    if (!apiKey) {
      const fallbackResult = evaluateHeuristics(userAnswer, targetAnswer, rationale);
      return NextResponse.json({
        ...fallbackResult,
        isAiPowered: false,
        note: 'Evaluated using built-in semantic matcher.'
      });
    }

    // Call Google Gemini API
    const genAI = new GoogleGenerativeAI(apiKey);
    const MODEL_CANDIDATES = [
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash'
    ];

    const prompt = track === 'NMAT'
      ? `You are a strict yet encouraging NMAT (National Medical Admission Test) reviewer professor covering Aptitude, Biology, Physics, Chemistry, and Social Science.
Evaluate the student's answer against the target answer for this flashcard question${subject ? ` (Subject: ${subject})` : ''}.

Question: "${question}"
Target Key / Answer: "${targetAnswer}"
Exam Rationale: "${rationale}"
Student's Answer: "${userAnswer}"

Grade the student's response semantically. Minor spelling variations, equivalent algebraic/numeric forms, standard scientific symbols/units (e.g., m/s^2, mol/L, pKa, ATP), or synonymous scientific phrasings should be accepted as 'correct'. If they understand the core concept or formula setup but missed key numbers, signs, or units, rate as 'partially_correct'. If completely inaccurate or irrelevant, rate as 'incorrect'.

Return ONLY valid JSON matching this schema:
{
  "verdict": "correct" | "partially_correct" | "incorrect",
  "score": number (0 to 100),
  "feedback": "A concise 1-2 sentence warm, encouraging evaluation of the student's response",
  "rationale": "Clear scientific, mathematical, or logical explanation why this is the answer",
  "suggestedAnswer": "Clean, concise target answer"
}`
      : `You are a strict yet encouraging Nutrition and Dietetics Board Exam reviewer professor.
Evaluate the student's answer against the target answer for this flashcard question.

Question: "${question}"
Target Key / Answer: "${targetAnswer}"
Clinical / Exam Rationale: "${rationale}"
Student's Answer: "${userAnswer}"

Grade the student's response semantically. Minor spelling variations, abbreviations (e.g., CKD for Chronic Kidney Disease, TPN for Total Parenteral Nutrition, IBW for Ideal Body Weight), or synonymous medical phrasings should be accepted as 'correct'. If they understand the core concept but missed key numbers/units, rate as 'partially_correct'. If completely inaccurate or irrelevant, rate as 'incorrect'.

Return ONLY valid JSON matching this schema:
{
  "verdict": "correct" | "partially_correct" | "incorrect",
  "score": number (0 to 100),
  "feedback": "A concise 1-2 sentence warm, encouraging evaluation of the student's response",
  "rationale": "Clear clinical/biochemical explanation why this is the answer",
  "suggestedAnswer": "Clean, concise target answer"
}`;

    for (const modelName of MODEL_CANDIDATES) {
      try {
        const model = genAI.getGenerativeModel(
          {
            model: modelName,
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.2
            }
          },
          { timeout: 10000 }
        );

        const result = await model.generateContent(prompt);
        const text = result.response.text();

        if (!text) continue;

        let cleanText = text.trim();
        if (cleanText.startsWith('```')) {
          cleanText = cleanText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        }

        const parsed: AIGradeResponse = JSON.parse(cleanText);
        const gradePayload = {
          ...parsed,
          isAiPowered: true
        };

        // Persist grade evaluation to database cache
        await setCachedAnswerGrade(question, userAnswer || '', gradePayload);

        return NextResponse.json(gradePayload);
      } catch (err) {
        console.warn(`Model ${modelName} failed in check-answer, trying next:`, err);
      }
    }
    throw new Error('All model candidates failed in check-answer');
  } catch (error) {
    console.error('Error in /api/check-answer:', error);
    
    // Graceful fallback on error
    try {
      const body = await req.clone().json().catch(() => ({}));
      const fallback = evaluateHeuristics(body.userAnswer || '', body.targetAnswer || '', body.rationale || '');
      return NextResponse.json({
        ...fallback,
        isAiPowered: false,
        note: 'AI evaluation timed out; fallback semantic scoring applied.'
      });
    } catch {
      return NextResponse.json(
        {
          verdict: 'incorrect',
          score: 0,
          feedback: 'Error evaluating answer. Please try again.',
          rationale: '',
          suggestedAnswer: ''
        },
        { status: 500 }
      );
    }
  }
}
