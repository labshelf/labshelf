// The words of an import preview, shared by every app that shows one.
import type { MigrationPlan } from "./planMigration.js";

/** @returns the non-zero counts of a plan as sentences ("3 new papers"), in a fixed order */
export function deriveImportCountSentences(counts: MigrationPlan["counts"]): string[] {
  const sentences: Array<[number, string]> = [
    [counts.new, "new papers"],
    [counts.held, "already in your library"],
    [counts.attachPdf, "PDFs added to papers you have"],
    [counts.withoutPdf, "without a PDF"],
    [counts.problems, "with problems"],
  ];
  return sentences.filter(([n]) => n > 0).map(([n, text]) => `${n} ${text}`);
}
