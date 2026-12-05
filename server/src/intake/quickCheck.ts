/**
 * src/intake/quickCheck.ts
 *
 * Loads data/keywords.json once and checks an extracted text against it.
 * The same tokenSet is used by scripts/extractKeywords.ts, so scores always match.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const STOP = new Set([
  'the', 'and', 'der', 'die', 'das', 'und', 'for', 'with', 'page', 'seite',
  'von', 'mit', 'ist', 'are', 'was', 'not', 'this', 'that', 'from', 'oder',
]);

export function tokenSet(text: string): Set<string> {
  const found = text.toLowerCase().match(/[a-zäöüß]{3,}/g) ?? [];
  return new Set(found.filter((w) => !STOP.has(w)));
}

const KeywordFile = z.object({
  createdAt: z.string(),
  minMatches: z.number().int().min(1),
  keywords: z.array(z.string()).min(1),
});
type KeywordFile = z.infer<typeof KeywordFile>;

let cached: KeywordFile | null = null;

function load(): KeywordFile {
  if (cached) return cached;
  const file = path.resolve(process.env['KEYWORDS_FILE'] ?? 'data/keywords.json');
  // Fails loudly at first use if the file is missing or invalid.
  cached = KeywordFile.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
  return cached;
}

export type QuickCheckResult = {
  accepted: boolean;
  hits: number;
  minMatches: number;
  matched: string[];
  reason?: string;
};

export function quickCheck(text: string): QuickCheckResult {
  const { keywords, minMatches } = load();
  if (text.trim().length < 200) {
    return { accepted: false, hits: 0, minMatches, matched: [], reason: 'Too little text. It may be a scan.' };
  }
  const words = tokenSet(text);
  const matched = keywords.filter((k) => words.has(k));
  const accepted = matched.length >= minMatches;
  return {
    accepted,
    hits: matched.length,
    minMatches,
    matched,
    ...(accepted ? {} : { reason: 'This does not look like a test requirements document.' }),
  };
}
