'use client';

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  X, 
  Upload,
  Download, 
  FileText,
  Check, 
  Package, 
  FileCheck, 
  Loader2, 
  Sparkles,
  FileSpreadsheet,
  Code2,
  Trash2,
  AlertCircle,
  Plus,
  CheckCircle2,
  FolderUp,
  Layers,
  Award,
  Globe,
  GraduationCap,
  BookOpenCheck
} from 'lucide-react';
import { Deck, DeckCategory } from '@/types';
import { deckService } from '@/lib/services/deckService';
import { OFFICIAL_PRC_EXAMS } from '@/lib/data/prc-exams';
import { useNutriStore } from '@/lib/store/useNutriStore';
import { ankiImporter, AnkiDeckPreview } from '@/lib/importers/anki';
import { pdfImporter } from '@/lib/importers/pdf/pdfImporter';
import { parseQuizletExamText } from '@/lib/importers/pdf/quizletPdfParser';
import { htmlImporter } from '@/lib/importers/html/htmlImporter';
import { parseHtmlExamText } from '@/lib/importers/html/htmlExamParser';
import { importService } from '@/lib/importers/importService';
import { ImportableFileFormat } from '@/lib/importers/types';
import { NDLESubject, NDLE_SUBJECT_LIST, NDLE_SUBJECT_CONFIGS } from '@/types/ndle';
import { NMAT_SUBJECT_LIST, inferNmatSubjectFromText, isNmatDeck, isNmatSubjectName } from '@/types/nmat';
import { batchClassifyCards } from '@/lib/services/ndleClassifierService';
import { toast } from 'sonner';

interface ImportExportModalProps {
  decks: Deck[];
  selectedDeckId?: string | null;
  onImportSuccess: () => void;
  onClose: () => void;
}

type ImportTabMode = 'prc_exams' | 'bulk' | 'anki' | 'pdf' | 'html' | 'csv_json' | 'ndle_review';

export interface QueuedImportFile {
  id: string;
  file: File;
  name: string;
  size: number;
  format: ImportableFileFormat;
  status: 'pending' | 'previewing' | 'ready' | 'importing' | 'success' | 'error';
  deckTitle: string;
  category: DeckCategory | string;
  estimatedCards: number;
  detectedDecksCount: number;
  selected: boolean;
  progress: number;
  progressMessage?: string;
  error?: string;
}

const CATEGORIES: DeckCategory[] = [
  'Food Service Systems',
  'Clinical Nutrition',
  'Nutritional Biochemistry',
  'Public Health & Community',
  'Maternal & Child Nutrition',
  'General Dietetics'
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFormatBadge(format: ImportableFileFormat) {
  switch (format) {
    case 'anki':
      return {
        label: 'Anki (.apkg)',
        bg: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20',
        icon: Package
      };
    case 'pdf':
      return {
        label: 'PDF Exam',
        bg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
        icon: FileText
      };
    case 'csv':
      return {
        label: 'CSV / TSV',
        bg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
        icon: FileSpreadsheet
      };
    case 'json':
      return {
        label: 'JSON Deck',
        bg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
        icon: Code2
      };
    case 'html':
      return {
        label: 'HTML Exam',
        bg: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/20',
        icon: Globe
      };
    default:
      return {
        label: 'Unknown',
        bg: 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20',
        icon: AlertCircle
      };
  }
}

export const ImportExportModal: React.FC<ImportExportModalProps> = ({
  decks,
  selectedDeckId,
  onImportSuccess,
  onClose
}) => {
  const currentTrack = useNutriStore((s) => s.currentTrack);
  const isNmat = currentTrack === 'NMAT';
  const activeCategories: string[] = isNmat ? NMAT_SUBJECT_LIST : CATEGORIES;
  const trackDecks = React.useMemo(
    () => decks.filter((d) => isNmat ? isNmatDeck(d) : !isNmatDeck(d)),
    [decks, isNmat]
  );

  const normalizeImportedDecksForTrack = (imported: Deck[], chosenCategory?: string): Deck[] => {
    if (!isNmat) return imported;
    return imported.map((d) => {
      const cat = chosenCategory && isNmatSubjectName(chosenCategory)
        ? chosenCategory
        : (isNmatSubjectName(d.category) ? d.category : inferNmatSubjectFromText(d.title || '', 'Verbal'));
      const existingTags = Array.isArray(d.tags) ? d.tags : [];
      const nextTags = existingTags.includes('track:nmat') ? existingTags : [...existingTags, 'NMAT', 'track:nmat'];
      return {
        ...d,
        track: 'NMAT' as const,
        category: cat,
        tags: nextTags,
        cards: (d.cards || []).map((c) => ({
          ...c,
          ndleSubject: undefined,
          nmatSubject: c.nmatSubject || cat,
        })),
      };
    });
  };

  const [activeTab, setActiveTab] = useState<'import' | 'export'>('import');
  const [importType, setImportType] = useState<ImportTabMode>('bulk');

  // Bulk Upload State
  const bulkFileInputRef = useRef<HTMLInputElement>(null);
  const [queuedFiles, setQueuedFiles] = useState<QueuedImportFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [bulkOverallMessage, setBulkOverallMessage] = useState<string>('');
  const [bulkImportCompletedSummary, setBulkImportCompletedSummary] = useState<{
    successfulFiles: number;
    totalDecks: number;
    totalCards: number;
  } | null>(null);

  // Anki Single/Detailed Import State
  const ankiFileInputRef = useRef<HTMLInputElement>(null);
  const [ankiFile, setAnkiFile] = useState<File | null>(null);
  const [ankiPreview, setAnkiPreview] = useState<{ decks: AnkiDeckPreview[]; totalCards: number; hasMedia: boolean } | null>(null);
  const [selectedAnkiDeckIds, setSelectedAnkiDeckIds] = useState<string[]>([]);
  const [ankiProgressMsg, setAnkiProgressMsg] = useState<string>('');
  const [ankiProgressPercent, setAnkiProgressPercent] = useState<number>(0);

  // PDF Single Import State
  const pdfFileInputRef = useRef<HTMLInputElement>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfDeckTitle, setPdfDeckTitle] = useState(isNmat ? 'NMAT Practice Deck' : 'Food Service - NDLE 2021 Exam');
  const [pdfCategory, setPdfCategory] = useState<DeckCategory | string>(isNmat ? 'Verbal' : 'Food Service Systems');
  const [pdfExtractedCards, setPdfExtractedCards] = useState<number>(0);

  // CSV/JSON Single/Direct Import State
  const csvFileInputRef = useRef<HTMLInputElement>(null);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvDeckTitle, setCsvDeckTitle] = useState('');
  const [csvCategory, setCsvCategory] = useState<DeckCategory | string>(isNmat ? 'Verbal' : 'General Dietetics');
  const [csvDetectedCards, setCsvDetectedCards] = useState<number>(0);

  // HTML Interactive Exam Single Import State
  const htmlFileInputRef = useRef<HTMLInputElement>(null);
  const [htmlFile, setHtmlFile] = useState<File | null>(null);
  const [htmlDeckTitle, setHtmlDeckTitle] = useState(isNmat ? 'NMAT Interactive Exam' : 'Nutrition & Dietetics Exam');
  const [htmlCategory, setHtmlCategory] = useState<DeckCategory | string>(isNmat ? 'Verbal' : 'Clinical Nutrition');
  const [htmlDetectedCards, setHtmlDetectedCards] = useState<number>(0);
  const [htmlPasteText, setHtmlPasteText] = useState('');
  const [htmlInputMode, setHtmlInputMode] = useState<'file' | 'paste'>('file');
  const [htmlPreviewCards, setHtmlPreviewCards] = useState<Array<{
    front: string;
    back: string;
    options: string[];
    rationale?: string;
  }>>([]);

  // NDLE AI Categorization & Review State
  const [ndlePasteText, setNdlePasteText] = useState('');
  const [ndleDeckTitle, setNdleDeckTitle] = useState('NDLE Board Reviewer');
  const [ndleParsedCards, setNdleParsedCards] = useState<Array<{
    id: string;
    front: string;
    back: string;
    rationale: string;
    subject: NDLESubject;
    confidence: number;
    reasoning: string;
  }>>([]);
  const [isClassifyingNdle, setIsClassifyingNdle] = useState(false);

  // Export state
  const [exportDeckId, setExportDeckId] = useState<string>(selectedDeckId || trackDecks[0]?.id || decks[0]?.id || '');
  const [exportFormat, setExportFormat] = useState<'json' | 'csv'>('csv');
  const [isProcessing, setIsProcessing] = useState(false);

  // ---------------------------------------------------------------------------
  // Bulk File Queue Management & Preview Pipeline
  // ---------------------------------------------------------------------------
  const handleFilesAdded = (files: File[]) => {
    if (!files || files.length === 0) return;

    setBulkImportCompletedSummary(null);

    const newItems: QueuedImportFile[] = files.map((file) => {
      const format = importService.detectFormat(file.name);
      const fallbackTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
      return {
        id: `file-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
        file,
        name: file.name,
        size: file.size,
        format,
        status: 'pending',
        deckTitle: fallbackTitle,
        category: isNmat ? inferNmatSubjectFromText(fallbackTitle, 'Verbal') : 'General Dietetics',
        estimatedCards: 0,
        detectedDecksCount: 1,
        selected: true,
        progress: 0
      };
    });

    setQueuedFiles((prev) => [...prev, ...newItems]);
  };

  // Preview pending items in background
  useEffect(() => {
    const pendingItem = queuedFiles.find((f) => f.status === 'pending');
    if (!pendingItem) return;

    let isMounted = true;

    // Mark as previewing
    queueMicrotask(() => {
      if (isMounted) {
        setQueuedFiles((prev) =>
          prev.map((item) => (item.id === pendingItem.id ? { ...item, status: 'previewing' } : item))
        );
      }
    });

    importService
      .previewFile(pendingItem.file, isNmat ? 'NMAT' : 'NDLE')
      .then((preview) => {
        if (!isMounted) return;
        setQueuedFiles((prev) =>
          prev.map((item) => {
            if (item.id !== pendingItem.id) return item;
            return {
              ...item,
              status: preview.error ? 'error' : 'ready',
              deckTitle: preview.title || item.deckTitle,
              category: isNmat
                ? inferNmatSubjectFromText(preview.title || item.deckTitle, 'Verbal')
                : (preview.category || item.category),
              estimatedCards: preview.cardsCount,
              detectedDecksCount: preview.decksCount || 1,
              error: preview.error
            };
          })
        );
      })
      .catch((err: unknown) => {
        if (!isMounted) return;
        const msg = err instanceof Error ? err.message : 'Failed to analyze file';
        setQueuedFiles((prev) =>
          prev.map((item) => (item.id === pendingItem.id ? { ...item, status: 'error', error: msg } : item))
        );
      });

    return () => {
      isMounted = false;
    };
  }, [queuedFiles, isNmat]);

  const handleRemoveQueueItem = (id: string) => {
    setQueuedFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const handleToggleSelectAll = (select: boolean) => {
    setQueuedFiles((prev) => prev.map((item) => ({ ...item, selected: select })));
  };

  const handleClearQueue = () => {
    setQueuedFiles([]);
    setBulkImportCompletedSummary(null);
  };

  // ---------------------------------------------------------------------------
  // Bulk Import Execution
  // ---------------------------------------------------------------------------
  const handleExecuteBulkImport = async () => {
    if (isProcessing) return;
    const toImport = queuedFiles.filter((item) => item.selected && item.status !== 'error');
    if (toImport.length === 0) {
      toast.error('No valid files selected for import');
      return;
    }

    setIsProcessing(true);
    setBulkImportCompletedSummary(null);

    const allImportedDecks: Deck[] = [];
    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < toImport.length; i++) {
      const current = toImport[i];

      // Update current item to importing
      setQueuedFiles((prev) =>
        prev.map((it) =>
          it.id === current.id
            ? { ...it, status: 'importing', progress: 15, progressMessage: 'Preparing...' }
            : it
        )
      );

      setBulkOverallMessage(`Importing ${i + 1} of ${toImport.length}: ${current.name}...`);

      try {
        const res = await importService.importFile(current.file, {
          title: current.deckTitle,
          category: current.category,
          track: isNmat ? 'NMAT' : 'NDLE',
          onProgress: (p) => {
            setQueuedFiles((prev) =>
              prev.map((it) =>
                it.id === current.id
                  ? { ...it, progress: p.progress, progressMessage: p.message }
                  : it
              )
            );
          }
        });

        if (res.errors.length > 0) {
          throw new Error(res.errors.join('; '));
        }

        if (res.decks.length === 0) {
          throw new Error('No flashcards found in this file');
        }

        allImportedDecks.push(...normalizeImportedDecksForTrack(res.decks, current.category));
        successCount++;

        setQueuedFiles((prev) =>
          prev.map((it) =>
            it.id === current.id
              ? { ...it, status: 'success', progress: 100, progressMessage: 'Imported!' }
              : it
          )
        );
      } catch (err: unknown) {
        failCount++;
        const msg = err instanceof Error ? err.message : 'Import failed';
        setQueuedFiles((prev) =>
          prev.map((it) =>
            it.id === current.id
              ? { ...it, status: 'error', error: msg, progressMessage: 'Failed' }
              : it
          )
        );
      }
    }

    setIsProcessing(false);
    setBulkOverallMessage('');

    if (allImportedDecks.length > 0) {
      await useNutriStore.getState().importMultipleDecks(allImportedDecks);

      const totalCards = allImportedDecks.reduce((sum, d) => sum + d.cards.length, 0);
      setBulkImportCompletedSummary({
        successfulFiles: successCount,
        totalDecks: allImportedDecks.length,
        totalCards
      });

      toast.success(
        `Bulk import complete! Added ${allImportedDecks.length} deck${
          allImportedDecks.length > 1 ? 's' : ''
        } with ${totalCards} cards! 🎉`
      );

      onImportSuccess();
    } else {
      toast.error(`All ${failCount} files failed to import. Please check file contents.`);
    }
  };

  // ---------------------------------------------------------------------------
  // Dedicated Tab Handlers (Anki / PDF / CSV) with multi-file auto routing
  // ---------------------------------------------------------------------------
  const handleAnkiFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    if (files.length > 1) {
      // Multiple Anki files selected: route directly to Bulk Upload
      handleFilesAdded(files);
      setImportType('bulk');
      toast.info(`Added ${files.length} Anki packages to the Bulk Upload queue!`);
      e.target.value = '';
      return;
    }

    const file = files[0];
    setAnkiFile(file);
    setIsProcessing(true);
    setAnkiProgressMsg('Analyzing collection database...');

    try {
      const preview = await ankiImporter.previewPackage(file);
      setAnkiPreview(preview);
      setSelectedAnkiDeckIds(preview.decks.map((d) => d.id));
      toast.success(`Found ${preview.decks.length} decks with ${preview.totalCards} cards!`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to parse Anki package';
      toast.error(msg);
      setAnkiFile(null);
      setAnkiPreview(null);
    } finally {
      setIsProcessing(false);
      e.target.value = '';
    }
  };

  const handleImportAnki = async () => {
    if (isProcessing) return;
    if (!ankiFile) {
      toast.error('Please select an Anki .colpkg or .apkg file');
      return;
    }

    setIsProcessing(true);
    try {
      const result = await ankiImporter.importData(ankiFile, {
        selectedDeckIds: selectedAnkiDeckIds,
        onProgress: (p) => {
          setAnkiProgressMsg(p.message);
          setAnkiProgressPercent(p.progress);
        }
      });

      if (result.errors.length > 0) {
        throw new Error(result.errors.join('; '));
      }

      await useNutriStore.getState().importMultipleDecks(normalizeImportedDecksForTrack(result.decks));
      toast.success(`Imported ${result.decks.length} decks (${result.totalCards} cards) successfully! 🎉`);
      onImportSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Anki import failed';
      toast.error(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePdfFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    if (files.length > 1) {
      // Multiple PDFs selected: route directly to Bulk Upload
      handleFilesAdded(files);
      setImportType('bulk');
      toast.info(`Added ${files.length} exam PDFs to the Bulk Upload queue!`);
      e.target.value = '';
      return;
    }

    const file = files[0];
    setPdfFile(file);
    setIsProcessing(true);

    try {
      const rawText = await pdfImporter.extractTextFromPdf(file);
      const parsed = parseQuizletExamText(rawText);
      if (parsed.cards.length === 0) {
        toast.error('No flashcards found in this PDF. Please ensure it has numbered questions with answers or rationales.');
        setPdfExtractedCards(0);
      } else {
        setPdfExtractedCards(parsed.cards.length);
        const nextTitle = parsed.title || file.name.replace(/\.[^/.]+$/, '');
        setPdfDeckTitle(nextTitle);
        setPdfCategory(isNmat ? inferNmatSubjectFromText(nextTitle, 'Verbal') : parsed.category);
        toast.success(`Parsed ${parsed.cards.length} questions from ${file.name}!`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to parse PDF';
      toast.error(msg);
      setPdfFile(null);
      setPdfExtractedCards(0);
    } finally {
      setIsProcessing(false);
      e.target.value = '';
    }
  };

  const handleImportPdf = async () => {
    if (isProcessing) return;
    if (!pdfFile) {
      toast.error('Please select a PDF file first');
      return;
    }

    setIsProcessing(true);
    try {
      const result = await pdfImporter.importData(pdfFile, {
        deckTitle: pdfDeckTitle,
        category: pdfCategory as DeckCategory
      });

      if (result.decks.length === 0 || result.totalCards === 0) {
        throw new Error('No flashcards could be parsed from this PDF');
      }

      await useNutriStore.getState().importMultipleDecks(normalizeImportedDecksForTrack(result.decks, pdfCategory));
      toast.success(`Created deck "${result.decks[0]?.title}" with ${result.totalCards} cards! 🎉`);
      onImportSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'PDF import failed';
      toast.error(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCsvFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    if (files.length > 1) {
      handleFilesAdded(files);
      setImportType('bulk');
      toast.info(`Added ${files.length} spreadsheet files to Bulk Upload queue!`);
      e.target.value = '';
      return;
    }

    const file = files[0];
    setCsvFile(file);
    setIsProcessing(true);

    try {
      const preview = await importService.previewFile(file);
      if (preview.error) {
        toast.error(preview.error);
        setCsvFile(null);
        setCsvDetectedCards(0);
      } else {
        setCsvDetectedCards(preview.cardsCount);
        setCsvDeckTitle(preview.title);
        setCsvCategory(isNmat ? inferNmatSubjectFromText(preview.title || file.name, 'Verbal') : preview.category);
        toast.success(`Detected ${preview.cardsCount} cards in ${file.name}!`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to parse file';
      toast.error(msg);
      setCsvFile(null);
      setCsvDetectedCards(0);
    } finally {
      setIsProcessing(false);
      e.target.value = '';
    }
  };

  const handleImportCsv = async () => {
    if (isProcessing) return;
    if (!csvFile) {
      toast.error('Please select a CSV or JSON file first');
      return;
    }

    setIsProcessing(true);
    try {
      const result = await importService.importFile(csvFile, {
        title: csvDeckTitle,
        category: csvCategory as DeckCategory
      });

      if (result.decks.length === 0 || result.totalCards === 0) {
        throw new Error('No flashcards could be parsed from this file');
      }

      await useNutriStore.getState().importMultipleDecks(normalizeImportedDecksForTrack(result.decks, csvCategory));
      toast.success(`Imported ${result.decks.length} deck(s) with ${result.totalCards} cards! 🎉`);
      onImportSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Import failed';
      toast.error(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleHtmlFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    if (files.length > 1) {
      handleFilesAdded(files);
      setImportType('bulk');
      toast.info(`Added ${files.length} HTML files to Bulk Upload queue!`);
      e.target.value = '';
      return;
    }

    const file = files[0];
    setHtmlFile(file);
    setIsProcessing(true);

    try {
      const text = await file.text();
      const parsed = parseHtmlExamText(text, file.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' '));
      setHtmlDeckTitle(parsed.title);
      setHtmlCategory(isNmat ? inferNmatSubjectFromText(parsed.title || file.name, 'Verbal') : parsed.category);
      setHtmlDetectedCards(parsed.cards.length);
      setHtmlPreviewCards(
        parsed.cards.slice(0, 3).map((c) => ({
          front: c.front || '',
          back: c.back || '',
          options: c.options || [],
          rationale: c.rationale || ''
        }))
      );
      toast.success(`Detected ${parsed.cards.length} questions with aligned choices in "${parsed.title}"!`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to parse HTML exam';
      toast.error(msg);
      setHtmlFile(null);
      setHtmlDetectedCards(0);
    } finally {
      setIsProcessing(false);
      e.target.value = '';
    }
  };

  const handleHtmlPasteAnalyze = () => {
    if (!htmlPasteText.trim()) {
      toast.error('Please paste the HTML exam code first');
      return;
    }

    try {
      const parsed = parseHtmlExamText(htmlPasteText, 'Pasted Interactive Exam');
      if (parsed.cards.length === 0) {
        toast.error('No question items or quiz data could be detected in the pasted HTML');
        return;
      }
      setHtmlDeckTitle(parsed.title);
      setHtmlCategory(isNmat ? inferNmatSubjectFromText(parsed.title || 'Pasted', 'Verbal') : parsed.category);
      setHtmlDetectedCards(parsed.cards.length);
      setHtmlPreviewCards(
        parsed.cards.slice(0, 3).map((c) => ({
          front: c.front || '',
          back: c.back || '',
          options: c.options || [],
          rationale: c.rationale || ''
        }))
      );
      toast.success(`Extracted ${parsed.cards.length} questions with aligned answer choices!`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to parse pasted HTML';
      toast.error(msg);
    }
  };

  const handleImportHtml = async () => {
    if (isProcessing) return;
    if (htmlInputMode === 'file' && !htmlFile) {
      toast.error('Please select an HTML file first');
      return;
    }
    if (htmlInputMode === 'paste' && !htmlPasteText.trim()) {
      toast.error('Please paste HTML content first');
      return;
    }

    setIsProcessing(true);
    try {
      let result;
      if (htmlInputMode === 'file' && htmlFile) {
        result = await htmlImporter.importData(htmlFile, {
          deckTitle: htmlDeckTitle,
          category: htmlCategory as DeckCategory
        });
      } else {
        result = await htmlImporter.importData(htmlPasteText, {
          deckTitle: htmlDeckTitle || 'Pasted Interactive Exam',
          category: htmlCategory as DeckCategory
        });
      }

      if (result.decks.length === 0 || result.totalCards === 0) {
        throw new Error(result.errors.join('; ') || 'No cards could be parsed from the HTML exam');
      }

      await useNutriStore.getState().importMultipleDecks(normalizeImportedDecksForTrack(result.decks, htmlCategory));
      toast.success(`Imported "${result.decks[0].title}" with ${result.totalCards} cards & aligned choices! 🎉`);
      onImportSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Import failed';
      toast.error(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const [importingPrcId, setImportingPrcId] = useState<string | null>(null);

  const handleImportPrcExam = async (examId: string) => {
    if (isProcessing) return;
    setIsProcessing(true);
    setImportingPrcId(examId);
    try {
      const deck = await deckService.importOfficialPrcDeck(examId);
      toast.success(`Imported "${deck.title}" with ${deck.cards.length} official board questions! 🎉`);
      onImportSuccess();
      onClose();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to import PRC exam deck');
    } finally {
      setIsProcessing(false);
      setImportingPrcId(null);
    }
  };

  const handleImportAllPrcExams = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    setImportingPrcId('all');
    try {
      const decks = await deckService.importAllOfficialPrcDecks();
      const total = decks.reduce((sum, d) => sum + d.cards.length, 0);
      toast.success(`Imported all 3 PRC official exam decks (${total} questions total)! 🏆`);
      onImportSuccess();
      onClose();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to import PRC exams');
    } finally {
      setIsProcessing(false);
      setImportingPrcId(null);
    }
  };

  const handleLoadFoodServiceDeck = async () => {
    setIsProcessing(true);
    try {
      const deck = await deckService.importQuizletFoodServiceDeck();
      toast.success(`Imported "${deck.title}" with ${deck.cards.length} board exam questions! 🥑`);
      onImportSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load deck';
      toast.error(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleParseAndClassifyNdle = async () => {
    if (!ndlePasteText.trim()) {
      toast.error('Please paste card text or question pairs first');
      return;
    }

    setIsClassifyingNdle(true);
    try {
      const rawLines = ndlePasteText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const extracted: Array<{ front: string; back: string; rationale: string }> = [];

      for (let i = 0; i < rawLines.length; i++) {
        const line = rawLines[i];
        if (line.includes('\t')) {
          const parts = line.split('\t').map((p) => p.trim());
          if (parts.length >= 2 && parts[0] && parts[1]) {
            extracted.push({ front: parts[0], back: parts[1], rationale: parts[2] || '' });
          }
        } else if (line.includes(';') || line.includes(',')) {
          const sep = line.includes(';') ? ';' : ',';
          const parts = line.split(sep).map((p) => p.trim());
          if (parts.length >= 2 && parts[0] && parts[1]) {
            extracted.push({ front: parts[0], back: parts[1], rationale: parts[2] || '' });
          }
        } else if (line.toLowerCase().startsWith('q:') || line.toLowerCase().startsWith('question:')) {
          const nextLine = rawLines[i + 1] || '';
          if (nextLine.toLowerCase().startsWith('a:') || nextLine.toLowerCase().startsWith('answer:')) {
            extracted.push({
              front: line.replace(/^(q|question):\s*/i, '').trim(),
              back: nextLine.replace(/^(a|answer):\s*/i, '').trim(),
              rationale: '',
            });
            i++;
          }
        }
      }

      if (extracted.length === 0) {
        toast.error('No card pairs detected. Use "Question [Tab] Answer" or "Question, Answer" on each line.');
        setIsClassifyingNdle(false);
        return;
      }

      const classified = await batchClassifyCards(extracted);
      const cardsWithSubjects = classified.map((item, idx) => ({
        id: `ndle-card-${idx}-${Date.now()}`,
        front: item.card.front,
        back: item.card.back || '',
        rationale: item.card.rationale || '',
        subject: item.classification.subject,
        confidence: item.classification.confidence,
        reasoning: item.classification.reasoning,
      }));

      setNdleParsedCards(cardsWithSubjects);
      toast.success(`Classified ${cardsWithSubjects.length} cards across the 3 NDLE subjects! Verify or override tags below.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Classification failed';
      toast.error(msg);
    } finally {
      setIsClassifyingNdle(false);
    }
  };

  const handleUpdateParsedCardSubject = (index: number, newSubject: NDLESubject) => {
    setNdleParsedCards((prev) => {
      const updated = [...prev];
      if (updated[index]) {
        updated[index] = {
          ...updated[index],
          subject: newSubject,
          confidence: 1.0,
          reasoning: 'Manually verified / overridden by user',
        };
      }
      return updated;
    });
  };

  const handleImportNdleCards = async () => {
    if (isProcessing) return;
    if (ndleParsedCards.length === 0) {
      toast.error('No classified cards to import');
      return;
    }

    setIsProcessing(true);
    try {
      const deck = await deckService.createDeck(
        {
          title: ndleDeckTitle || 'NDLE Reviewer Deck',
          description: `NDLE board exam flashcards auto-categorized into official PRC subjects.`,
          category: 'Clinical Nutrition',
          icon: 'Award',
          color: '#059669',
          tags: ['NDLE', 'PRC', 'Auto-Categorized'],
        },
        ndleParsedCards.map((c) => ({
          front: c.front,
          back: c.back,
          rationale: c.rationale,
          ndleSubject: c.subject,
          tags: [NDLE_SUBJECT_CONFIGS[c.subject].code, 'NDLE'],
        }))
      );

      await useNutriStore.getState().loadDecks();
      toast.success(`Imported "${deck.title}" with ${ndleParsedCards.length} categorized board cards! 🎉`);
      onImportSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to import cards';
      toast.error(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Export Handling
  // ---------------------------------------------------------------------------
  const handleExportFullMasterBackup = async (format: 'json' | 'sql') => {
    setIsProcessing(true);
    try {
      // 1. Gather all local decks & cards
      const allDecks = await deckService.getDecks();
      const allLogs = await deckService.getReviewLogs();
      const allPlaylists = await deckService.getPlaylists();

      // 2. Gather localStorage configurations
      let groupFilters = null;
      let nmatGroupFilters = null;
      let cbleExamHistory = null;
      let userPrefs = null;
      let activeSession = null;
      if (typeof window !== 'undefined') {
        try {
          const rawFilters = localStorage.getItem('nutriboard_card_group_filters_v1');
          if (rawFilters) groupFilters = JSON.parse(rawFilters);
          const rawNmatFilters = localStorage.getItem('nutriboard_nmat_group_filters_v1');
          if (rawNmatFilters) nmatGroupFilters = JSON.parse(rawNmatFilters);
          const rawExamHist = localStorage.getItem('cble_exam_history');
          if (rawExamHist) cbleExamHistory = JSON.parse(rawExamHist);
          const rawPrefs = localStorage.getItem('nutrianki_prefs_v1');
          if (rawPrefs) userPrefs = JSON.parse(rawPrefs);
          const rawSess = localStorage.getItem('nutrianki_active_session_v1');
          if (rawSess) activeSession = JSON.parse(rawSess);
        } catch (e) {
          console.warn('Error reading localStorage for backup:', e);
        }
      }

      // 3. Compute Analytics & Board Readiness Metrics
      let analytics = null;
      try {
        analytics = await deckService.getAnalyticsData();
      } catch (e) {
        console.warn('Could not compute analytics:', e);
      }

      const totalCards = allDecks.reduce((sum, d) => sum + (d.cards?.length || 0), 0);
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

      if (format === 'json') {
        const fullBackupPayload = {
          metadata: {
            appName: 'Nutriboard',
            backupVersion: '2.0',
            exportedAt: new Date().toISOString(),
            totalDecks: allDecks.length,
            totalCards,
            totalReviewLogs: allLogs.length,
            totalPlaylists: allPlaylists.length,
          },
          decks: allDecks,
          reviewLogs: allLogs,
          playlists: allPlaylists,
          cardGroupFilters: groupFilters,
          nmatGroupFilters,
          cbleExamHistory,
          analyticsAndGraphs: analytics,
          userPreferences: userPrefs || useNutriStore.getState().preferences,
          activeSessionCheckpoint: activeSession || useNutriStore.getState().activeSession,
        };

        const blob = new Blob([JSON.stringify(fullBackupPayload, null, 2)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `nutriboard_master_backup_${totalCards}_cards_${timestamp}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        toast.success(`Exported complete master backup (${totalCards} cards, ${allLogs.length} review logs)!`);
      } else {
        // SQL Seed Script for any PostgreSQL / Supabase
        const escapeSql = (val: any): string => {
          if (val === null || val === undefined) return 'NULL';
          if (typeof val === 'object') {
            return `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;
          }
          return `'${String(val).replace(/'/g, "''")}'`;
        };

        const sqlChunks: string[] = [
          '-- ====================================================================',
          `-- Nutriboard Complete System & Progress Seed Dump`,
          `-- Exported At: ${new Date().toISOString()}`,
          `-- Decks: ${allDecks.length} | Cards: ${totalCards} | Review Logs: ${allLogs.length}`,
          '-- Compatible with: Supabase, Neon, Railway, Local Postgres',
          '-- ====================================================================\n',
          'BEGIN;\n',
          "SET session_replication_role = 'replica';\n",
          `CREATE TABLE IF NOT EXISTS public.decks (
  id TEXT PRIMARY KEY,
  user_id UUID DEFAULT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Clinical Nutrition',
  icon TEXT DEFAULT '🥑',
  color TEXT DEFAULT '#7FA98B',
  tags JSONB DEFAULT '[]'::jsonb,
  track TEXT DEFAULT 'NDLE',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.flashcards (
  id TEXT PRIMARY KEY,
  deck_id TEXT NOT NULL REFERENCES public.decks(id) ON DELETE CASCADE,
  user_id UUID DEFAULT NULL,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  rationale TEXT DEFAULT '',
  options JSONB DEFAULT '[]'::jsonb,
  tags JSONB DEFAULT '[]'::jsonb,
  ndle_subject TEXT DEFAULT NULL,
  nmat_subject TEXT DEFAULT NULL,
  practice_area_id TEXT DEFAULT NULL,
  unassigned BOOLEAN DEFAULT FALSE,
  difficulty TEXT,
  leitner_box INT DEFAULT 1,
  user_notes TEXT DEFAULT '',
  sm2 JSONB NOT NULL DEFAULT '{"interval":0,"easeFactor":2.5,"repetitions":0,"dueDate":""}'::jsonb,
  last_reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.playlists (
  id TEXT PRIMARY KEY,
  user_id UUID DEFAULT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  deck_ids JSONB DEFAULT '[]'::jsonb,
  color TEXT DEFAULT '#7FA98B',
  icon TEXT DEFAULT '🎵',
  track TEXT DEFAULT 'NDLE',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_preferences (
  user_id TEXT PRIMARY KEY,
  preferences JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.study_sessions (
  id TEXT PRIMARY KEY,
  user_id UUID DEFAULT NULL,
  deck_id TEXT NOT NULL,
  deck_title TEXT NOT NULL,
  mode TEXT NOT NULL,
  current_index INT NOT NULL DEFAULT 0,
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  timer_duration_seconds INT NOT NULL DEFAULT 0,
  cards_queue JSONB NOT NULL DEFAULT '[]'::jsonb,
  results JSONB NOT NULL DEFAULT '[]'::jsonb,
  start_time BIGINT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.study_logs (
  id TEXT PRIMARY KEY DEFAULT ('log-' || substr(md5(random()::text || clock_timestamp()::text), 1, 16)),
  user_id UUID DEFAULT NULL,
  card_id TEXT NOT NULL,
  deck_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  rating TEXT NOT NULL,
  user_answer TEXT DEFAULT '',
  is_correct BOOLEAN DEFAULT TRUE,
  time_spent_seconds INT DEFAULT 0,
  verdict TEXT DEFAULT 'correct',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- CBLE Exam Results Table
CREATE TABLE IF NOT EXISTS public.cble_exam_results (
  id TEXT PRIMARY KEY,
  user_id UUID DEFAULT NULL,
  examinee_name TEXT NOT NULL DEFAULT 'BRIGETTE',
  examination_name TEXT NOT NULL DEFAULT 'NDLE PRC EXAMINATION',
  subject TEXT NOT NULL DEFAULT 'MIXED SUBJECT',
  total_questions INT NOT NULL DEFAULT 100,
  correct_count INT NOT NULL DEFAULT 0,
  score_percentage NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  is_passed BOOLEAN NOT NULL DEFAULT FALSE,
  time_spent_seconds INT NOT NULL DEFAULT 0,
  user_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  category_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  completed_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- CBLE Questions Pool Table
CREATE TABLE IF NOT EXISTS public.cble_questions (
  id TEXT PRIMARY KEY,
  question_number INT,
  subject TEXT NOT NULL DEFAULT 'MIXED SUBJECT',
  category TEXT NOT NULL DEFAULT 'General Nutrition',
  question TEXT NOT NULL,
  image_url TEXT,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_answer TEXT NOT NULL DEFAULT 'A',
  explanation TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- AI Caches
CREATE TABLE IF NOT EXISTS public.ai_explanation_cache (
  id TEXT PRIMARY KEY,
  question_text TEXT NOT NULL,
  user_answer TEXT NOT NULL,
  is_correct BOOLEAN NOT NULL DEFAULT FALSE,
  ai_explanation JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ai_grade_cache (
  id TEXT PRIMARY KEY,
  question_text TEXT NOT NULL,
  user_answer TEXT NOT NULL,
  grade_result JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cble_question_reframes (
  original_stem TEXT PRIMARY KEY,
  reframed_stem TEXT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure default generator and optional user_id
ALTER TABLE IF EXISTS public.decks ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE IF EXISTS public.flashcards ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE IF EXISTS public.playlists ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE IF EXISTS public.study_sessions ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE IF EXISTS public.study_logs ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE IF EXISTS public.study_logs ALTER COLUMN id SET DEFAULT ('log-' || substr(md5(random()::text || clock_timestamp()::text), 1, 16));

-- High performance indexes
CREATE INDEX IF NOT EXISTS idx_decks_user_id ON public.decks(user_id);
CREATE INDEX IF NOT EXISTS idx_decks_updated_at ON public.decks(updated_at);
CREATE INDEX IF NOT EXISTS idx_flashcards_deck_id ON public.flashcards(deck_id);
CREATE INDEX IF NOT EXISTS idx_flashcards_user_id ON public.flashcards(user_id);
CREATE INDEX IF NOT EXISTS idx_flashcards_updated_at ON public.flashcards(updated_at);
CREATE INDEX IF NOT EXISTS idx_flashcards_ndle_subject ON public.flashcards(ndle_subject);
CREATE INDEX IF NOT EXISTS idx_playlists_user_id ON public.playlists(user_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_user ON public.study_sessions(user_id, is_completed, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_logs_user ON public.study_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_logs_deck ON public.study_logs(deck_id);
CREATE INDEX IF NOT EXISTS idx_cble_exam_results_created ON public.cble_exam_results(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cble_questions_subject ON public.cble_questions(subject);
CREATE INDEX IF NOT EXISTS idx_ai_explanation_created ON public.ai_explanation_cache(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_grade_created ON public.ai_grade_cache(created_at DESC);

-- Enable RLS & permissive migration policies
ALTER TABLE public.decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cble_exam_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cble_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_explanation_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_grade_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cble_question_reframes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all access to decks" ON public.decks;
CREATE POLICY "Allow all access to decks" ON public.decks FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to flashcards" ON public.flashcards;
CREATE POLICY "Allow all access to flashcards" ON public.flashcards FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to playlists" ON public.playlists;
CREATE POLICY "Allow all access to playlists" ON public.playlists FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to user_preferences" ON public.user_preferences;
CREATE POLICY "Allow all access to user_preferences" ON public.user_preferences FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to study_sessions" ON public.study_sessions;
CREATE POLICY "Allow all access to study_sessions" ON public.study_sessions FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to study_logs" ON public.study_logs;
CREATE POLICY "Allow all access to study_logs" ON public.study_logs FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to cble_exam_results" ON public.cble_exam_results;
CREATE POLICY "Allow all access to cble_exam_results" ON public.cble_exam_results FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to cble_questions" ON public.cble_questions;
CREATE POLICY "Allow all access to cble_questions" ON public.cble_questions FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to ai_explanation_cache" ON public.ai_explanation_cache;
CREATE POLICY "Allow all access to ai_explanation_cache" ON public.ai_explanation_cache FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to ai_grade_cache" ON public.ai_grade_cache;
CREATE POLICY "Allow all access to ai_grade_cache" ON public.ai_grade_cache FOR ALL USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all access to cble_question_reframes" ON public.cble_question_reframes;
CREATE POLICY "Allow all access to cble_question_reframes" ON public.cble_question_reframes FOR ALL USING (true) WITH CHECK (true);
\n`,
          '-- 1. DECKS'
        ];

        for (const deck of allDecks) {
          const deckTrack = deck.track || (isNmatDeck(deck) ? 'NMAT' : 'NDLE');
          sqlChunks.push(
            `INSERT INTO public.decks (id, title, description, category, icon, color, tags, track, updated_at) VALUES (${escapeSql(deck.id)}, ${escapeSql(deck.title)}, ${escapeSql(deck.description)}, ${escapeSql(deck.category)}, ${escapeSql(deck.icon)}, ${escapeSql(deck.color)}, ${escapeSql(deck.tags)}, ${escapeSql(deckTrack)}, NOW()) ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description, category = EXCLUDED.category, track = EXCLUDED.track, updated_at = NOW();`
          );
        }

        sqlChunks.push('\n-- 2. FLASHCARDS');
        for (const deck of allDecks) {
          for (const c of deck.cards || []) {
            sqlChunks.push(
              `INSERT INTO public.flashcards (id, deck_id, front, back, rationale, options, tags, ndle_subject, nmat_subject, practice_area_id, unassigned, difficulty, leitner_box, user_notes, sm2, last_reviewed_at, updated_at) VALUES (${escapeSql(c.id)}, ${escapeSql(deck.id)}, ${escapeSql(c.front)}, ${escapeSql(c.back)}, ${escapeSql(c.rationale)}, ${escapeSql(c.options || [])}, ${escapeSql(c.tags || [])}, ${escapeSql(c.ndleSubject || null)}, ${escapeSql(c.nmatSubject || null)}, ${escapeSql(c.practiceAreaId || null)}, ${Boolean(c.unassigned)}, ${escapeSql(c.difficulty || 'medium')}, ${c.leitnerBox || 1}, ${escapeSql(c.userNotes || '')}, ${escapeSql(c.sm2 || { interval: 0, easeFactor: 2.5, repetitions: 0, dueDate: new Date().toISOString() })}, ${escapeSql(c.lastReviewedAt || null)}, NOW()) ON CONFLICT (id) DO UPDATE SET front = EXCLUDED.front, back = EXCLUDED.back, rationale = EXCLUDED.rationale, options = EXCLUDED.options, tags = EXCLUDED.tags, ndle_subject = EXCLUDED.ndle_subject, nmat_subject = EXCLUDED.nmat_subject, practice_area_id = EXCLUDED.practice_area_id, unassigned = EXCLUDED.unassigned, difficulty = EXCLUDED.difficulty, leitner_box = EXCLUDED.leitner_box, sm2 = EXCLUDED.sm2, updated_at = NOW();`
            );
          }
        }

        if (allLogs.length > 0) {
          sqlChunks.push('\n-- 3. STUDY & REVIEW LOGS');
          let logSeq = 1;
          for (const log of allLogs) {
            const safeLogId =
              log.id && typeof log.id === 'string' && log.id.trim().length > 0
                ? log.id.trim()
                : `log-${log.cardId || 'card'}-${log.createdAt ? new Date(log.createdAt).getTime() : Date.now()}-${logSeq++}`;

            sqlChunks.push(
              `INSERT INTO public.study_logs (id, card_id, deck_id, mode, rating, user_answer, is_correct, time_spent_seconds, verdict, created_at) VALUES (${escapeSql(safeLogId)}, ${escapeSql(log.cardId || 'unknown-card')}, ${escapeSql(log.deckId || 'unknown-deck')}, ${escapeSql(log.mode || 'spaced-repetition')}, ${escapeSql(log.rating || 'good')}, ${escapeSql(log.userAnswer || '')}, ${Boolean(log.isCorrect)}, ${Number(log.timeSpentSeconds || 0)}, ${escapeSql(log.verdict || (log.isCorrect ? 'correct' : 'incorrect'))}, ${escapeSql(log.createdAt || new Date().toISOString())}) ON CONFLICT (id) DO NOTHING;`
            );
          }
        }

        if (allPlaylists.length > 0) {
          sqlChunks.push('\n-- 4. PLAYLISTS');
          for (const pl of allPlaylists) {
            sqlChunks.push(
              `INSERT INTO public.playlists (id, title, description, deck_ids, color, icon, track, updated_at) VALUES (${escapeSql(pl.id)}, ${escapeSql(pl.title)}, ${escapeSql(pl.description || '')}, ${escapeSql(pl.deckIds || [])}, ${escapeSql(pl.color || '#7FA98B')}, ${escapeSql(pl.icon || '🎵')}, ${escapeSql(pl.track || 'NDLE')}, NOW()) ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, deck_ids = EXCLUDED.deck_ids, track = EXCLUDED.track, updated_at = NOW();`
            );
          }
        }

        if (userPrefs) {
          sqlChunks.push('\n-- 5. USER PREFERENCES');
          sqlChunks.push(
            `INSERT INTO public.user_preferences (user_id, preferences, updated_at) VALUES ('00000000-0000-0000-0000-000000000001', ${escapeSql(userPrefs)}, NOW()) ON CONFLICT (user_id) DO UPDATE SET preferences = EXCLUDED.preferences, updated_at = NOW();`
          );
        }

        sqlChunks.push(`
-- Restore foreign key checks & triggers
SET session_replication_role = 'origin';

COMMIT;

-- Verify Ingestion Results
SELECT 
  (SELECT count(*) FROM public.decks) as total_decks,
  (SELECT count(*) FROM public.flashcards) as total_flashcards,
  (SELECT count(*) FROM public.study_logs) as total_study_logs;
`);

        const blob = new Blob([sqlChunks.join('\n')], { type: 'application/sql' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `nutriboard_database_seed_${totalCards}_cards_${timestamp}.sql`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        toast.success(`Exported complete PostgreSQL seed SQL with ${totalCards} cards & ${allLogs.length} progress logs!`);
      }
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'Master backup export failed';
      toast.error(errorMsg);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleExport = async () => {
    if (!exportDeckId) {
      toast.error('Please select a deck to export');
      return;
    }

    try {
      const targetDeck = decks.find((d) => d.id === exportDeckId);
      const titleSlug = (targetDeck?.title || 'deck').toLowerCase().replace(/[^a-z0-9]/g, '_');

      let fileData: string;
      let fileType: string;
      let fileName: string;

      if (exportFormat === 'json') {
        fileData = await deckService.exportDeckToJson(exportDeckId);
        fileType = 'application/json';
        fileName = `nutriboard_${titleSlug}.json`;
      } else {
        fileData = await deckService.exportDeckToCsv(exportDeckId);
        fileType = 'text/csv;charset=utf-8;';
        fileName = `nutriboard_${titleSlug}.csv`;
      }

      const blob = new Blob([fileData], { type: fileType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast.success(`Exported ${fileName} successfully!`);
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'Export failed';
      toast.error(errorMsg);
    }
  };

  // Selected files count & total cards in queue
  const selectedQueuedFiles = queuedFiles.filter((f) => f.selected);
  const totalSelectedCards = selectedQueuedFiles.reduce((sum, f) => sum + f.estimatedCards, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-export-title"
        initial={{ scale: 0.96, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.96, opacity: 0 }}
        className="w-full max-w-3xl rounded-3xl bg-[var(--bg-surface)] border-2 border-[var(--border-color)] shadow-[var(--modal-shadow)] overflow-hidden my-6 flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 sm:p-6 border-b border-[var(--border-subtle)] flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center shadow-xs">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <h2 id="import-export-title" className="text-lg font-black text-[var(--text-main)]">
                Import & Export Flashcards
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Bulk upload Anki collections, exam PDFs, CSV spreadsheets, & JSON decks
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Close import and export modal"
            className="p-2 rounded-2xl text-[var(--text-subtle)] hover:text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab switch: Import vs Export */}
        <div
          role="tablist"
          aria-label="Import or export options"
          className="flex border-b border-[var(--border-subtle)] px-6 pt-2 bg-[var(--bg-surface-subtle)]/40 flex-shrink-0"
        >
          <button
            role="tab"
            aria-selected={activeTab === 'import'}
            onClick={() => setActiveTab('import')}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'import'
                ? 'border-[var(--primary)] text-[var(--primary)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import Decks & Cards</span>
          </button>

          <button
            role="tab"
            aria-selected={activeTab === 'export'}
            onClick={() => setActiveTab('export')}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'export'
                ? 'border-[var(--primary)] text-[var(--primary)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Deck</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1">
          {activeTab === 'import' ? (
            <div className="space-y-4">
              {/* Import Type Selector Pills */}
              <div className={`grid grid-cols-2 sm:grid-cols-3 ${isNmat ? 'lg:grid-cols-5' : 'lg:grid-cols-7'} gap-2`}>
                {!isNmat && (
                <button
                  type="button"
                  onClick={() => setImportType('prc_exams')}
                  className={`py-2 px-2.5 rounded-2xl text-xs font-bold border-2 transition-all flex items-center justify-center gap-1.5 cursor-pointer relative ${
                    importType === 'prc_exams'
                      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)] shadow-xs'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                  <span className="truncate">PRC Exams</span>
                  <span className="ml-1 px-1.5 py-0.2 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-[9px] rounded-full font-bold">
                    600 Qs
                  </span>
                </button>
                )}
                <button
                  type="button"
                  onClick={() => setImportType('bulk')}
                  className={`py-2 px-2.5 rounded-2xl text-xs font-bold border-2 transition-all flex items-center justify-center gap-1.5 cursor-pointer relative ${
                    importType === 'bulk'
                      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)] shadow-xs'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                  <span className="truncate">Bulk Upload</span>
                  {queuedFiles.length > 0 && (
                    <span className="ml-1 px-1.5 py-0.2 bg-[var(--primary)] text-white text-[10px] rounded-full font-bold">
                      {queuedFiles.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setImportType('anki')}
                  className={`py-2 px-2.5 rounded-2xl text-xs font-bold border-2 transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    importType === 'anki'
                      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)] shadow-xs'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  <Package className="w-3.5 h-3.5 flex-shrink-0" />
                  <span className="truncate">Anki Package</span>
                </button>

                <button
                  type="button"
                  onClick={() => setImportType('pdf')}
                  className={`py-2 px-2.5 rounded-2xl text-xs font-bold border-2 transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    importType === 'pdf'
                      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)] shadow-xs'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  <FileCheck className="w-3.5 h-3.5 flex-shrink-0" />
                  <span className="truncate">Quizlet PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => setImportType('html')}
                  className={`py-2 px-2.5 rounded-2xl text-xs font-bold border-2 transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    importType === 'html'
                      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)] shadow-xs'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5 text-cyan-500 flex-shrink-0" />
                  <span className="truncate">HTML Exam</span>
                </button>

                <button
                  type="button"
                  onClick={() => setImportType('csv_json')}
                  className={`py-2 px-2.5 rounded-2xl text-xs font-bold border-2 transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    importType === 'csv_json'
                      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)] shadow-xs'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 flex-shrink-0" />
                  <span className="truncate">CSV / JSON</span>
                </button>

                {!isNmat && (
                <button
                  type="button"
                  onClick={() => setImportType('ndle_review')}
                  className={`py-2 px-2.5 rounded-2xl text-xs font-bold border-2 transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    importType === 'ndle_review'
                      ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)] shadow-xs'
                      : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-surface-subtle)]'
                  }`}
                >
                  <Award className="w-3.5 h-3.5 text-primary flex-shrink-0" />
                  <span className="truncate">AI NDLE Tag</span>
                </button>
                )}
              </div>

              {/* ----------------------------------------------------------- */}
              {/* ----------------------------------------------------------- */}
              {/* TAB 0: OFFICIAL PRC BOARD EXAM QUESTION BANKS               */}
              {/* ----------------------------------------------------------- */}
              {importType === 'prc_exams' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-3xl bg-gradient-to-r from-amber-500/10 via-emerald-500/10 to-blue-500/10 border border-[var(--border-color)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                          Official PRC Question Banks
                        </span>
                        <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                          600 Verified Questions
                        </span>
                      </div>
                      <h3 className="font-extrabold text-sm text-[var(--text-main)]">
                        Philippine NDLE Licensure Examination Sets (2021 & 2019)
                      </h3>
                      <p className="text-xs text-[var(--text-muted)] max-w-xl">
                        Pre-transcribed from official PRC board exam booklets. Zero OCR delay, complete with options A–D, verified answers, clinical rationales, and margin calculations.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleImportAllPrcExams}
                      disabled={isProcessing}
                      className="px-4 py-2.5 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-bold shadow-sm transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer active:scale-95 disabled:opacity-50"
                    >
                      {isProcessing && importingPrcId === 'all' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4 text-amber-300" />
                      )}
                      <span>Import All 3 Decks (600 Qs)</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {OFFICIAL_PRC_EXAMS.map((exam) => (
                      <div
                        key={exam.id}
                        className="p-4 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--primary)]/50 transition-all flex flex-col justify-between space-y-4"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="px-2 py-0.5 rounded-lg text-[10px] font-extrabold uppercase bg-[var(--primary-light)] text-[var(--primary)]">
                              {exam.year} • {exam.setLetter}
                            </span>
                            <span className="text-[11px] font-bold text-[var(--text-muted)]">
                              {exam.totalCards} MCQs
                            </span>
                          </div>

                          <h4 className="font-bold text-xs text-[var(--text-main)] leading-snug">
                            {exam.title}
                          </h4>

                          <p className="text-[11px] text-[var(--text-muted)] line-clamp-3 leading-relaxed">
                            {exam.description}
                          </p>
                        </div>

                        <div className="pt-2 border-t border-[var(--border-color)] flex items-center justify-between">
                          <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> 100% Verified
                          </span>

                          <button
                            type="button"
                            onClick={() => handleImportPrcExam(exam.id)}
                            disabled={isProcessing}
                            className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-subtle)] hover:bg-[var(--primary)] hover:text-white border border-[var(--border-color)] text-xs font-bold text-[var(--text-main)] transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {isProcessing && importingPrcId === exam.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <GraduationCap className="w-3 h-3" />
                            )}
                            <span>Import Deck</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="p-3 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-[11px] text-[var(--text-muted)] flex items-center justify-between">
                    <span>
                      📖 Looking for the raw text reviewer? Full human-readable Markdown docs are located in <code className="text-[var(--primary)] font-mono">docs/prc-board-exams/</code>.
                    </span>
                  </div>
                </div>
              )}

              {/* TAB 1: BULK MULTI-FORMAT UPLOAD                             */}
              {/* ----------------------------------------------------------- */}
              {importType === 'bulk' && (
                <div className="space-y-4">
                  {/* Multi-File Dropzone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      const files = Array.from(e.dataTransfer.files || []);
                      handleFilesAdded(files);
                    }}
                    onClick={() => bulkFileInputRef.current?.click()}
                    className={`relative border-2 border-dashed rounded-3xl p-6 text-center cursor-pointer transition-all space-y-2 group overflow-hidden ${
                      isDragging
                        ? 'border-[var(--primary)] bg-[var(--primary-light)]/40 scale-[1.01]'
                        : 'border-[var(--border-color)] hover:border-[var(--primary)] bg-[var(--bg-surface-subtle)]/40 hover:bg-[var(--primary-light)]/20'
                    }`}
                  >
                    <input
                      ref={bulkFileInputRef}
                      type="file"
                      multiple
                      accept=".colpkg,.apkg,.zip,.bin,.pdf,.csv,.tsv,.txt,.json,.html,.htm,application/pdf,application/json,text/csv,text/plain,text/html"
                      onChange={(e) => {
                        const files = Array.from(e.target.files || []);
                        handleFilesAdded(files);
                        e.target.value = '';
                      }}
                      className="hidden"
                      aria-label="Upload multiple importable flashcard files"
                    />

                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center group-hover:scale-110 transition-transform">
                      <FolderUp className="w-6 h-6" />
                    </div>

                    <div className="space-y-1">
                      <p className="text-xs font-black text-[var(--text-main)]">
                        {isDragging ? 'Drop your files here to import!' : 'Drag & drop multiple files, or click to browse'}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Select any combination of Anki packages, Quizlet PDFs, CSV spreadsheets, JSON decks, and HTML Interactive Exams
                      </p>
                    </div>

                    {/* Supported file extension badges */}
                    <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
                        .apkg / .colpkg
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                        .pdf
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border border-cyan-500/20">
                        .html / .htm
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                        .csv / .tsv
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                        .json
                      </span>
                    </div>
                  </div>

                  {/* Summary of Last Bulk Import if completed */}
                  {bulkImportCompletedSummary && (
                    <motion.div
                      initial={{ opacity: 0, y: -5 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2.5 text-emerald-700 dark:text-emerald-300 font-bold">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
                        <div>
                          <span>
                            Imported {bulkImportCompletedSummary.totalDecks} deck(s) with{' '}
                            {bulkImportCompletedSummary.totalCards} cards across{' '}
                            {bulkImportCompletedSummary.successfulFiles} file(s)!
                          </span>
                          <p className="text-[11px] font-normal text-emerald-600 dark:text-emerald-400 mt-0.5">
                            All cards have been saved and indexed in your local reviewer library.
                          </p>
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {/* Bulk Overall Progress Banner */}
                  {isProcessing && bulkOverallMessage && (
                    <div className="p-3.5 rounded-2xl bg-[var(--primary-light)]/40 border border-[var(--primary)]/30 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-[var(--primary)]">
                        <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
                        <span>{bulkOverallMessage}</span>
                      </div>
                    </div>
                  )}

                  {/* Upload Queue Section */}
                  {queuedFiles.length > 0 && (
                    <div className="space-y-3">
                      {/* Queue Controls Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[var(--text-main)] pb-2 border-b border-[var(--border-subtle)]">
                        <div className="flex items-center gap-2">
                          <span className="flex items-center gap-1.5">
                            <Layers className="w-4 h-4 text-[var(--primary)]" />
                            <span>Queued Files ({queuedFiles.length})</span>
                          </span>
                          <span className="text-[11px] font-bold text-[var(--primary)] bg-[var(--primary-light)] px-2.5 py-0.5 rounded-full">
                            ~{totalSelectedCards} cards selected
                          </span>
                        </div>

                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() => handleToggleSelectAll(true)}
                            className="text-[var(--primary)] hover:underline cursor-pointer"
                          >
                            Select All
                          </button>
                          <span className="text-[var(--text-subtle)]">|</span>
                          <button
                            type="button"
                            onClick={() => handleToggleSelectAll(false)}
                            className="text-[var(--text-subtle)] hover:underline cursor-pointer"
                          >
                            Deselect All
                          </button>
                          <span className="text-[var(--text-subtle)]">|</span>
                          <button
                            type="button"
                            onClick={() => bulkFileInputRef.current?.click()}
                            className="text-[var(--primary)] hover:underline flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add More</span>
                          </button>
                          <span className="text-[var(--text-subtle)]">|</span>
                          <button
                            type="button"
                            onClick={handleClearQueue}
                            className="text-rose-500 hover:underline cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      {/* Queued Items List */}
                      <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                        <AnimatePresence>
                          {queuedFiles.map((item) => {
                            const badge = getFormatBadge(item.format);
                            const BadgeIcon = badge.icon;

                            return (
                              <motion.div
                                key={item.id}
                                layout
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, scale: 0.95 }}
                                className={`p-3 rounded-2xl border transition-all ${
                                  item.selected
                                    ? 'border-[var(--border-color)] bg-[var(--bg-surface)] shadow-xs'
                                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/30 opacity-60'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  {/* Left: Checkbox & File Info */}
                                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                    <input
                                      type="checkbox"
                                      checked={item.selected}
                                      disabled={isProcessing}
                                      onChange={(e) => {
                                        setQueuedFiles((prev) =>
                                          prev.map((f) =>
                                            f.id === item.id ? { ...f, selected: e.target.checked } : f
                                          )
                                        );
                                      }}
                                      className="mt-1 rounded text-[var(--primary)] cursor-pointer"
                                    />

                                    <div className="space-y-1 min-w-0 flex-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.bg}`}
                                        >
                                          <BadgeIcon className="w-3 h-3" />
                                          <span>{badge.label}</span>
                                        </span>

                                        <span className="text-xs font-bold text-[var(--text-main)] truncate max-w-[200px] sm:max-w-xs">
                                          {item.name}
                                        </span>

                                        <span className="text-[10px] text-[var(--text-subtle)]">
                                          ({formatFileSize(item.size)})
                                        </span>
                                      </div>

                                      {/* Editable Deck Title & Category Picker */}
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                        <div>
                                          <label className="text-[10px] font-bold text-[var(--text-muted)] block mb-0.5">
                                            Deck Name
                                          </label>
                                          <input
                                            type="text"
                                            value={item.deckTitle}
                                            disabled={isProcessing || item.status === 'success'}
                                            onChange={(e) => {
                                              const newTitle = e.target.value;
                                              setQueuedFiles((prev) =>
                                                prev.map((f) =>
                                                  f.id === item.id ? { ...f, deckTitle: newTitle } : f
                                                )
                                              );
                                            }}
                                            placeholder="Deck title..."
                                            className="w-full px-2.5 py-1 text-xs rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-[var(--text-main)] outline-none focus:border-[var(--primary)]"
                                          />
                                        </div>

                                        <div>
                                          <label className="text-[10px] font-bold text-[var(--text-muted)] block mb-0.5">
                                            Category
                                          </label>
                                          <select
                                            value={item.category}
                                            disabled={isProcessing || item.status === 'success'}
                                            onChange={(e) => {
                                              const newCat = e.target.value as DeckCategory;
                                              setQueuedFiles((prev) =>
                                                prev.map((f) =>
                                                  f.id === item.id ? { ...f, category: newCat } : f
                                                )
                                              );
                                            }}
                                            className="w-full px-2.5 py-1 text-xs rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-[var(--text-main)] outline-none cursor-pointer"
                                          >
                                            {activeCategories.map((cat) => (
                                              <option key={cat} value={cat}>
                                                {cat}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      </div>

                                      {/* Status / Error feedback */}
                                      {item.status === 'error' && item.error && (
                                        <p className="text-[11px] font-semibold text-rose-500 flex items-center gap-1 pt-1">
                                          <AlertCircle className="w-3 h-3 flex-shrink-0" />
                                          <span>{item.error}</span>
                                        </p>
                                      )}

                                      {/* Progress Bar during active import */}
                                      {item.status === 'importing' && (
                                        <div className="space-y-1 pt-1">
                                          <div className="flex items-center justify-between text-[10px] text-[var(--primary)] font-bold">
                                            <span>{item.progressMessage || 'Importing...'}</span>
                                            <span>{item.progress}%</span>
                                          </div>
                                          <div className="w-full h-1 bg-black/10 rounded-full overflow-hidden">
                                            <div
                                              className="h-full bg-[var(--primary)] transition-all duration-300"
                                              style={{ width: `${item.progress}%` }}
                                            />
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  {/* Right: Card Count Badge & Trash Button */}
                                  <div className="flex items-center gap-2 flex-shrink-0">
                                    {item.status === 'previewing' ? (
                                      <span className="text-[11px] font-semibold text-[var(--text-muted)] flex items-center gap-1 bg-[var(--bg-surface-subtle)] px-2 py-0.5 rounded-full">
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                        <span>Analyzing...</span>
                                      </span>
                                    ) : item.status === 'success' ? (
                                      <span className="text-[11px] font-bold text-emerald-600 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full flex items-center gap-1">
                                        <Check className="w-3 h-3" />
                                        <span>Imported</span>
                                      </span>
                                    ) : item.status === 'ready' ? (
                                      <span className="text-[11px] font-bold text-[var(--primary)] bg-[var(--primary-light)] px-2 py-0.5 rounded-full">
                                        {item.estimatedCards} cards
                                      </span>
                                    ) : null}

                                    <button
                                      type="button"
                                      disabled={isProcessing}
                                      onClick={() => handleRemoveQueueItem(item.id)}
                                      className="p-1.5 rounded-xl text-[var(--text-subtle)] hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                                      title="Remove from queue"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              </motion.div>
                            );
                          })}
                        </AnimatePresence>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ----------------------------------------------------------- */}
              {/* TAB 2: ANKI (.colpkg / .apkg) TAB                           */}
              {/* ----------------------------------------------------------- */}
              {importType === 'anki' && (
                <div className="space-y-4">
                  <div className="relative border-2 border-dashed border-[var(--border-color)] hover:border-[var(--primary)] rounded-3xl p-6 text-center cursor-pointer bg-[var(--bg-surface-subtle)]/40 hover:bg-[var(--primary-light)]/20 transition-all space-y-2 group overflow-hidden">
                    <input
                      ref={ankiFileInputRef}
                      type="file"
                      multiple
                      accept=".colpkg,.apkg,.zip,.bin,application/octet-stream,application/zip,application/x-zip-compressed,*/*"
                      onChange={handleAnkiFileSelect}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                      aria-label="Upload Anki collection (.colpkg) or deck package (.apkg)"
                    />
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center group-hover:scale-110 transition-transform pointer-events-none">
                      <Package className="w-6 h-6" />
                    </div>
                    <div className="space-y-1 pointer-events-none">
                      <p className="text-xs font-extrabold text-[var(--text-main)]">
                        {ankiFile ? ankiFile.name : 'Tap or drop Anki .colpkg or .apkg file here'}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Supports multiple packages, SQLite parsing, sub-decks, & media
                      </p>
                    </div>
                  </div>

                  {/* Anki Deck Preview & Selective Checkbox List */}
                  {ankiPreview && (
                    <div className="space-y-2 border border-[var(--border-color)] rounded-2xl p-4 bg-[var(--bg-surface)]">
                      <div className="flex items-center justify-between text-xs font-bold text-[var(--text-main)] pb-2 border-b border-[var(--border-subtle)]">
                        <span>Decks in Collection ({ankiPreview.decks.length})</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedAnkiDeckIds(ankiPreview.decks.map((d) => d.id))}
                            className="text-[11px] text-[var(--primary)] hover:underline cursor-pointer"
                          >
                            Select All
                          </button>
                          <span className="text-[var(--text-subtle)]">|</span>
                          <button
                            type="button"
                            onClick={() => setSelectedAnkiDeckIds([])}
                            className="text-[11px] text-[var(--text-subtle)] hover:underline cursor-pointer"
                          >
                            Deselect All
                          </button>
                        </div>
                      </div>

                      <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                        {ankiPreview.decks.map((d) => {
                          const isChecked = selectedAnkiDeckIds.includes(d.id);
                          return (
                            <label
                              key={d.id}
                              className="flex items-center justify-between p-2 rounded-xl hover:bg-[var(--bg-surface-subtle)] cursor-pointer text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0 pr-2">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedAnkiDeckIds([...selectedAnkiDeckIds, d.id]);
                                    } else {
                                      setSelectedAnkiDeckIds(selectedAnkiDeckIds.filter((id) => id !== d.id));
                                    }
                                  }}
                                  className="rounded text-[var(--primary)]"
                                />
                                <span className="font-semibold text-[var(--text-main)] truncate">{d.name}</span>
                              </div>
                              <span className="text-[11px] font-bold text-[var(--primary)] bg-[var(--primary-light)] px-2 py-0.5 rounded-full flex-shrink-0">
                                {d.cardCount} cards
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Progress Indicator */}
                  {isProcessing && ankiProgressMsg && (
                    <div className="p-3 rounded-2xl bg-[var(--primary-light)]/40 border border-[var(--primary)]/30 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-[var(--primary)]">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{ankiProgressMsg}</span>
                      </div>
                      {ankiProgressPercent > 0 && (
                        <div className="w-full h-1.5 bg-black/10 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[var(--primary)] transition-all duration-300"
                            style={{ width: `${ankiProgressPercent}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* ----------------------------------------------------------- */}
              {/* TAB 3: QUIZLET / EXAM PDF TAB                               */}
              {/* ----------------------------------------------------------- */}
              {importType === 'pdf' && (
                <div className="space-y-4">
                  {/* One click Food Service 2021 button */}
                  <div className="p-4 rounded-3xl bg-gradient-to-tr from-amber-50 to-orange-50 dark:from-amber-950/40 dark:to-orange-950/40 border-2 border-amber-200 dark:border-amber-800 flex items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <span className="text-xs font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-amber-600" /> Preloaded Reviewer
                      </span>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                        Food Service - NDLE 2021 Exam (200 cards with full rationales)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleLoadFoodServiceDeck}
                      disabled={isProcessing}
                      className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs shadow-xs transition-all flex-shrink-0 active:scale-95 cursor-pointer"
                    >
                      Import 200 Cards
                    </button>
                  </div>

                  {/* Dropzone for custom PDFs */}
                  <div className="relative border-2 border-dashed border-[var(--border-color)] hover:border-[var(--primary)] rounded-3xl p-6 text-center cursor-pointer bg-[var(--bg-surface-subtle)]/40 hover:bg-[var(--primary-light)]/20 transition-all space-y-2 group overflow-hidden">
                    <input
                      ref={pdfFileInputRef}
                      type="file"
                      multiple
                      accept=".pdf,application/pdf"
                      onChange={handlePdfFileSelect}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                      aria-label="Upload Quizlet or Exam PDF"
                    />
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center group-hover:scale-110 transition-transform pointer-events-none">
                      <FileCheck className="w-6 h-6" />
                    </div>
                    <div className="space-y-1 pointer-events-none">
                      <p className="text-xs font-extrabold text-[var(--text-main)]">
                        {pdfFile ? pdfFile.name : 'Tap or drop any Quizlet or Exam PDF here'}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Auto-detects numbered questions, choices A–D, answer keys & explanations. Multiple PDFs supported!
                      </p>
                    </div>
                  </div>

                  {pdfExtractedCards > 0 && (
                    <div className="grid grid-cols-2 gap-3 p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)]">
                      <div>
                        <label className="block text-xs font-bold text-[var(--text-subtle)] mb-1">
                          Deck Name
                        </label>
                        <input
                          type="text"
                          value={pdfDeckTitle}
                          onChange={(e) => setPdfDeckTitle(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs text-[var(--text-main)] outline-none focus:border-[var(--primary)]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-[var(--text-subtle)] mb-1">
                          Category
                        </label>
                        <select
                          value={pdfCategory}
                          onChange={(e) => setPdfCategory(e.target.value as DeckCategory)}
                          className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-main)] outline-none cursor-pointer"
                        >
                          {activeCategories.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 pt-1">
                        <Check className="w-3.5 h-3.5" /> Ready to import {pdfExtractedCards} parsed questions
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ----------------------------------------------------------- */}
              {/* TAB 4: HTML INTERACTIVE EXAM TAB                           */}
              {/* ----------------------------------------------------------- */}
              {importType === 'html' && (
                <div className="space-y-4">
                  {/* Mode toggle: Upload File vs Paste HTML Code */}
                  <div className="flex p-1 bg-[var(--bg-surface-subtle)] rounded-2xl border border-[var(--border-subtle)] gap-1">
                    <button
                      type="button"
                      onClick={() => setHtmlInputMode('file')}
                      className={`flex-1 py-1.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        htmlInputMode === 'file'
                          ? 'bg-[var(--bg-surface)] text-[var(--primary)] shadow-xs border border-[var(--border-subtle)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload HTML File</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setHtmlInputMode('paste')}
                      className={`flex-1 py-1.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        htmlInputMode === 'paste'
                          ? 'bg-[var(--bg-surface)] text-[var(--primary)] shadow-xs border border-[var(--border-subtle)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Paste HTML Code</span>
                    </button>
                  </div>

                  {htmlInputMode === 'file' ? (
                    <div className="relative border-2 border-dashed border-[var(--border-color)] hover:border-[var(--primary)] rounded-3xl p-6 text-center cursor-pointer bg-[var(--bg-surface-subtle)]/40 hover:bg-[var(--primary-light)]/20 transition-all space-y-2 group overflow-hidden">
                      <input
                        ref={htmlFileInputRef}
                        type="file"
                        multiple
                        accept=".html,.htm,text/html"
                        onChange={handleHtmlFileSelect}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                        aria-label="Upload HTML Interactive Exam"
                      />
                      <div className="w-12 h-12 mx-auto rounded-2xl bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 flex items-center justify-center group-hover:scale-110 transition-transform pointer-events-none">
                        <Globe className="w-6 h-6" />
                      </div>
                      <div className="space-y-1 pointer-events-none">
                        <p className="text-xs font-extrabold text-[var(--text-main)]">
                          {htmlFile ? htmlFile.name : 'Tap or drop any Interactive Exam HTML file here'}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Auto-aligns question stems, all 4 choices, and accurate answer keys from interactive exam scripts
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="relative">
                        <textarea
                          value={htmlPasteText}
                          onChange={(e) => setHtmlPasteText(e.target.value)}
                          placeholder="Paste raw HTML interactive exam code or script tags here..."
                          rows={5}
                          className="w-full p-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs text-[var(--text-main)] font-mono outline-none focus:border-[var(--primary)] resize-none"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleHtmlPasteAnalyze}
                          disabled={!htmlPasteText.trim()}
                          className="px-3.5 py-1.5 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 text-white font-bold text-xs shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Analyze & Extract Questions</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {htmlDetectedCards > 0 && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)]">
                        <div>
                          <label className="block text-xs font-bold text-[var(--text-subtle)] mb-1">
                            Deck Name
                          </label>
                          <input
                            type="text"
                            value={htmlDeckTitle}
                            onChange={(e) => setHtmlDeckTitle(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs text-[var(--text-main)] outline-none focus:border-[var(--primary)]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-[var(--text-subtle)] mb-1">
                            Category
                          </label>
                          <select
                            value={htmlCategory}
                            onChange={(e) => setHtmlCategory(e.target.value as DeckCategory)}
                            className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-main)] outline-none cursor-pointer"
                          >
                            {activeCategories.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="col-span-1 sm:col-span-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 pt-1">
                          <Check className="w-3.5 h-3.5" /> Successfully aligned {htmlDetectedCards} questions with choices & accurate answers!
                        </div>
                      </div>

                      {/* Preview Cards */}
                      {htmlPreviewCards.length > 0 && (
                        <div className="space-y-2 p-3 rounded-2xl bg-[var(--bg-surface-subtle)]/50 border border-[var(--border-subtle)]">
                          <span className="text-[11px] font-extrabold text-[var(--text-subtle)] uppercase tracking-wider block">
                            Sample Question Preview (First {htmlPreviewCards.length} Items)
                          </span>
                          <div className="space-y-2">
                            {htmlPreviewCards.map((pc, i) => (
                              <div key={i} className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2">
                                <p className="text-xs font-bold text-[var(--text-main)] leading-relaxed">
                                  <span className="text-[var(--primary)] mr-1">Q{i + 1}.</span> {pc.front}
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                                  {pc.options.map((opt, optIdx) => {
                                    const isCorrect = opt.toLowerCase() === pc.back.toLowerCase();
                                    return (
                                      <div
                                        key={optIdx}
                                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium flex items-center justify-between border ${
                                          isCorrect
                                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-bold'
                                            : 'bg-[var(--bg-surface-subtle)] border-transparent text-[var(--text-muted)]'
                                        }`}
                                      >
                                        <span className="truncate">{String.fromCharCode(65 + optIdx)}. {opt}</span>
                                        {isCorrect && (
                                          <span className="ml-1 text-[9px] px-1.5 py-0.2 rounded-full bg-emerald-500 text-white font-black flex-shrink-0">
                                            CORRECT
                                          </span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* ----------------------------------------------------------- */}
              {/* TAB 4: CSV / TSV / JSON TAB                                 */}
              {/* ----------------------------------------------------------- */}
              {importType === 'csv_json' && (
                <div className="space-y-4">
                  <div className="relative border-2 border-dashed border-[var(--border-color)] hover:border-[var(--primary)] rounded-3xl p-6 text-center cursor-pointer bg-[var(--bg-surface-subtle)]/40 hover:bg-[var(--primary-light)]/20 transition-all space-y-2 group overflow-hidden">
                    <input
                      ref={csvFileInputRef}
                      type="file"
                      multiple
                      accept=".csv,.tsv,.txt,.json,text/csv,application/json"
                      onChange={handleCsvFileSelect}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                      aria-label="Upload CSV, TSV, or JSON flashcard file"
                    />
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[var(--primary-light)] text-[var(--primary)] flex items-center justify-center group-hover:scale-110 transition-transform pointer-events-none">
                      <FileSpreadsheet className="w-6 h-6" />
                    </div>
                    <div className="space-y-1 pointer-events-none">
                      <p className="text-xs font-extrabold text-[var(--text-main)]">
                        {csvFile ? csvFile.name : 'Tap or drop CSV, TSV, or JSON files here'}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Supports Excel/Quizlet exports (Question, Answer, Rationale) and Nutriboard JSON backups
                      </p>
                    </div>
                  </div>

                  {csvDetectedCards > 0 && (
                    <div className="grid grid-cols-2 gap-3 p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)]">
                      <div>
                        <label className="block text-xs font-bold text-[var(--text-subtle)] mb-1">
                          Deck Name
                        </label>
                        <input
                          type="text"
                          value={csvDeckTitle}
                          onChange={(e) => setCsvDeckTitle(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs text-[var(--text-main)] outline-none focus:border-[var(--primary)]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-[var(--text-subtle)] mb-1">
                          Category
                        </label>
                        <select
                          value={csvCategory}
                          onChange={(e) => setCsvCategory(e.target.value as DeckCategory)}
                          className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-main)] outline-none cursor-pointer"
                        >
                          {activeCategories.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 pt-1">
                        <Check className="w-3.5 h-3.5" /> Ready to import {csvDetectedCards} flashcards
                      </div>
                    </div>
                  )}

                  {/* Format cheat sheet */}
                  <div className="p-3.5 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[11px] space-y-1 text-[var(--text-muted)]">
                    <p className="font-bold text-[var(--text-main)] flex items-center gap-1">
                      <span>💡 CSV Format Columns</span>
                    </p>
                    <p className="font-mono text-[10px] text-[var(--text-subtle)]">
                      Column 1: Question | Column 2: Answer | Column 3 (opt): Rationale | Column 4: Tags
                    </p>
                  </div>
                </div>
              )}

              {/* ----------------------------------------------------------- */}
              {/* TAB 5: AI NDLE AUTO-TAG & MANUAL REVIEW                     */}
              {/* ----------------------------------------------------------- */}
              {importType === 'ndle_review' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-3xl bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] space-y-3">
                    <div className="flex items-center gap-2">
                      <Award className="w-5 h-5 text-primary" />
                      <div>
                        <h4 className="font-bold text-xs text-[var(--text-main)]">
                          AI NDLE Auto-Categorization & Review
                        </h4>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Paste practice questions or flashcards below. Our AI classifier will tag each item into one of the 3 official NDLE subjects.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-bold text-[var(--text-subtle)] mb-1">
                          Deck Name
                        </label>
                        <input
                          type="text"
                          value={ndleDeckTitle}
                          onChange={(e) => setNdleDeckTitle(e.target.value)}
                          placeholder="e.g. NDLE Clinical Reviewer"
                          className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs text-[var(--text-main)] outline-none focus:border-[var(--primary)] font-medium"
                        />
                      </div>
                      <div className="flex items-end">
                        <button
                          type="button"
                          onClick={handleParseAndClassifyNdle}
                          disabled={isClassifyingNdle || !ndlePasteText.trim()}
                          className="w-full py-2 px-3 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          {isClassifyingNdle ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>{isClassifyingNdle ? 'Classifying Cards...' : 'Inspect & Classify with AI'}</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-[var(--text-subtle)] mb-1">
                        Paste Cards / Questions (Tab, Comma, or Q&A format)
                      </label>
                      <textarea
                        rows={5}
                        value={ndlePasteText}
                        onChange={(e) => setNdlePasteText(e.target.value)}
                        placeholder={`Question 1 [Tab] Correct Answer
Question 2 [Tab] Correct Answer
Or:
Q: What is the primary medical nutrition therapy for CKD Stage 4?
A: Protein restriction 0.6-0.8 g/kg/day with adequate caloric intake.`}
                        className="w-full p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-xs text-[var(--text-main)] outline-none focus:border-[var(--primary)] font-mono resize-y"
                      />
                    </div>
                  </div>

                  {/* Fallback Manual Review UI */}
                  {ndleParsedCards.length > 0 && (
                    <div className="space-y-3 pt-2">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="font-bold text-xs text-[var(--text-main)]">
                            Classification Review ({ndleParsedCards.length} Cards)
                          </span>
                          <p className="text-[10px] text-[var(--text-muted)]">
                            Review AI suggested subjects. You can override any tag using the dropdown selector before importing.
                          </p>
                        </div>
                      </div>

                      <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
                        {ndleParsedCards.map((card, idx) => {
                          const config = NDLE_SUBJECT_CONFIGS[card.subject];
                          return (
                            <div
                              key={card.id || idx}
                              className="p-3 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] space-y-2 hover:border-[var(--primary)]/60 transition-all text-xs"
                            >
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="font-semibold text-[var(--text-main)] flex-1">
                                  <span className="text-[var(--text-muted)] mr-1.5 font-bold">#{idx + 1}</span>
                                  {card.front}
                                </div>
                                <div className="sm:w-64 shrink-0">
                                  <select
                                    value={card.subject}
                                    onChange={(e) => handleUpdateParsedCardSubject(idx, e.target.value as NDLESubject)}
                                    className="w-full py-1 px-2 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-main)] outline-none cursor-pointer focus:border-[var(--primary)]"
                                  >
                                    {NDLE_SUBJECT_LIST.map((subj) => (
                                      <option key={subj} value={subj}>
                                        {NDLE_SUBJECT_CONFIGS[subj].code} ({NDLE_SUBJECT_CONFIGS[subj].weightPercentage}%) - {subj}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]/50 text-[11px]">
                                <div className="text-[var(--text-muted)] truncate max-w-sm">
                                  <strong className="text-[var(--text-main)]">Ans:</strong> {card.back}
                                </div>
                                <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-subtle)]">
                                  <span className="px-1.5 py-0.5 rounded bg-muted font-bold text-foreground">
                                    {config.code} ({config.weightPercentage}%)
                                  </span>
                                  <span>•</span>
                                  <span>{Math.round(card.confidence * 100)}% match</span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* ------------------------------------------------------------- */
            /* EXPORT TAB                                                    */
            /* ------------------------------------------------------------- */
            <div className="space-y-6">
              {/* Full System Master Backup Banner */}
              <div className="p-4 sm:p-5 rounded-2xl border-2 border-[var(--primary)] bg-[var(--primary-light)]/40 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-500" />
                      <h3 className="text-sm font-black text-[var(--text-main)]">
                        Full System & Live Progress Backup
                      </h3>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                      Exports all active cards in your collection ({decks.reduce((sum, d) => sum + d.cards.length, 0)} cards across {decks.length} decks), complete review history & answered questions, board readiness metrics, graphs/analytics data, custom filters, and study sessions.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => handleExportFullMasterBackup('json')}
                    disabled={isProcessing}
                    className="p-3 rounded-xl border border-[var(--primary)] bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    <span>Download Full Progress Backup (.json)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleExportFullMasterBackup('sql')}
                    disabled={isProcessing}
                    className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-main)] text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Code2 className="w-3.5 h-3.5 text-blue-500" />}
                    <span>Download PostgreSQL Seed (.sql)</span>
                  </button>
                </div>
              </div>

              {/* Single Deck Export */}
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-4">
                <h4 className="text-xs font-black uppercase tracking-wider text-[var(--text-subtle)]">
                  Or Export an Individual Deck
                </h4>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-subtle)] mb-1">
                    Select Deck to Export
                  </label>
                  <select
                    value={exportDeckId}
                    onChange={(e) => setExportDeckId(e.target.value)}
                    className="w-full p-3 rounded-2xl bg-[var(--bg-surface)] border-2 border-[var(--border-color)] text-xs font-bold text-[var(--text-main)] outline-none focus:border-[var(--primary)] cursor-pointer"
                  >
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} ({d.cards.length} cards)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-subtle)] mb-1">
                    Export Format
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setExportFormat('csv')}
                      className={`p-3 rounded-2xl border-2 text-xs font-bold transition-all cursor-pointer ${
                        exportFormat === 'csv'
                          ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)]'
                          : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      CSV (Excel / Quizlet / Anki)
                    </button>

                    <button
                      type="button"
                      onClick={() => setExportFormat('json')}
                      className={`p-3 rounded-2xl border-2 text-xs font-bold transition-all cursor-pointer ${
                        exportFormat === 'json'
                          ? 'border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)]'
                          : 'border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      JSON (Single Deck)
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-5 sm:p-6 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/30 flex-shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-2xl border border-[var(--border-color)] text-xs font-bold text-[var(--text-main)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
          >
            Close
          </button>

          {activeTab === 'import' ? (
            importType === 'bulk' ? (
              <button
                onClick={handleExecuteBulkImport}
                disabled={isProcessing || selectedQueuedFiles.length === 0}
                className="px-6 py-2.5 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 text-white text-xs font-bold shadow-sm transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
              >
                {isProcessing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                )}
                <span>
                  {isProcessing
                    ? 'Importing Files...'
                    : selectedQueuedFiles.length === 0
                    ? 'Select Files to Import'
                    : `Import ${selectedQueuedFiles.length} Selected File${
                        selectedQueuedFiles.length > 1 ? 's' : ''
                      } (~${totalSelectedCards} cards)`}
                </span>
              </button>
            ) : importType === 'anki' ? (
              <button
                onClick={handleImportAnki}
                disabled={isProcessing || !ankiFile || selectedAnkiDeckIds.length === 0}
                className="px-6 py-2.5 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 text-white text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>
                  {isProcessing
                    ? 'Importing Anki Decks...'
                    : `Import ${selectedAnkiDeckIds.length} Selected Decks`}
                </span>
              </button>
            ) : importType === 'pdf' ? (
              <button
                onClick={handleImportPdf}
                disabled={isProcessing || !pdfFile || pdfExtractedCards === 0}
                className="px-6 py-2.5 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 text-white text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>{isProcessing ? 'Importing PDF...' : `Import ${pdfExtractedCards} Parsed Cards`}</span>
              </button>
            ) : importType === 'html' ? (
              <button
                onClick={handleImportHtml}
                disabled={isProcessing || htmlDetectedCards === 0}
                className="px-6 py-2.5 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 text-white text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>{isProcessing ? 'Importing HTML Exam...' : `Import ${htmlDetectedCards} Exam Cards`}</span>
              </button>
            ) : importType === 'ndle_review' ? (
              <button
                onClick={handleImportNdleCards}
                disabled={isProcessing || ndleParsedCards.length === 0}
                className="px-6 py-2.5 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 text-white text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Award className="w-3.5 h-3.5" />}
                <span>
                  {isProcessing
                    ? 'Importing...'
                    : ndleParsedCards.length === 0
                    ? 'Classify Cards First'
                    : `Approve & Import ${ndleParsedCards.length} Verified Cards`}
                </span>
              </button>
            ) : (
              <button
                onClick={handleImportCsv}
                disabled={isProcessing || !csvFile || csvDetectedCards === 0}
                className="px-6 py-2.5 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 text-white text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>{isProcessing ? 'Importing...' : `Import ${csvDetectedCards} Cards`}</span>
              </button>
            )
          ) : (
            <button
              onClick={handleExport}
              disabled={!exportDeckId}
              className="px-6 py-2.5 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 text-white text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download File</span>
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
};
