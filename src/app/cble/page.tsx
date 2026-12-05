import { getCBLEExamQuestions } from "@/actions/cble";
import { CBLEExamView } from "@/components/cble/cble-exam-view";
import { CemMettlExamView } from "@/components/cble/CemMettlExamView";

export const dynamic = "force-dynamic";

export default async function CBLEPage({
  searchParams,
}: {
  searchParams?: Promise<{ count?: string; mode?: string; track?: string }> | { count?: string; mode?: string; track?: string };
}) {
  const resolvedParams = searchParams ? await searchParams : {};
  const requestedCount = resolvedParams?.count === "200" ? 200 : 100;
  const isNmat = (resolvedParams?.track || "").toLowerCase() === "nmat";
  const examMode = (resolvedParams?.mode || "mettl").toLowerCase();

  // If user is in NMAT mode or requested CEM / Mettl UI:
  if (isNmat || examMode === "mettl" || examMode === "nmat") {
    const examTrack = isNmat ? "NMAT" : "NDLE";
    const questions = await getCBLEExamQuestions(requestedCount, examTrack);
    const title = isNmat
      ? "CEM NMAT Mock Examination"
      : "Sample Test-copy / PRC-CBLE Licensure Simulation";

    return (
      <CemMettlExamView
        initialQuestions={questions}
        initialItemCount={requestedCount}
        examTrack={examTrack}
        testTitle={title}
      />
    );
  }

  // Classic PRC-CBLE Interface (NDLE only)
  const initialQuestions = await getCBLEExamQuestions(requestedCount, "NDLE");
  return <CBLEExamView initialQuestions={initialQuestions} initialItemCount={requestedCount} />;
}
