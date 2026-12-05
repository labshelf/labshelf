// Declares a glossary candidate: one term, symbol or abbreviation found in a paper, before it becomes a glossary entry.

export interface GlossaryCandidate { readonly kind: import("../entry.js").GlossaryKind; readonly term: string; readonly symbol?: string; readonly definition: string; readonly aliases?: readonly string[]; readonly page?: number; readonly quote: string; readonly confidence: number }
