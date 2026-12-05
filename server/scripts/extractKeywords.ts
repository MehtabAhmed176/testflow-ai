/**
 * scripts/extractKeywords.ts
 *
 * Reads PDFs, extracts keywords, writes data/keywords.json.
 *
 * Run from the backend folder:
 *   npx tsx scripts/extractKeywords.ts
 *   npx tsx scripts/extractKeywords.ts --samples test-fixtures/documents --out data/keywords.json --top 40 --min-share 0.3
 *
 * Which files count as what:
 *   - Files inside a folder named "other", or named other_*.pdf, are NEGATIVE examples (resume, receipt...).
 *   - Every other PDF is a requirements document.
 *   Negatives are optional, but they help a lot: they remove generic words.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { tokenSet } from '../src/intake/quickCheck'; // adjust path if needed

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}
const SAMPLES = arg('samples', '../test-fixtures/documents');
const OUT = arg('out', 'data/keywords.json');
const TOP = Number(arg('top', '40'));
const MIN_SHARE = Number(arg('min-share', '0.3')); // word must appear in at least 30% of requirement docs

type Doc = { name: string; isOther: boolean; words: Set<string> };

async function extractText(buffer: Buffer): Promise<string> {
  // Swap for your existing extraction wrapper if you want the exact same text path as the app.
  const mod: any = await import('pdf-parse');
  if (typeof mod.PDFParse === 'function') {
    const parser = new mod.PDFParse({ data: buffer }); // pdf-parse v2
    try {
      return (await parser.getText()).text as string;
    } finally {
      await parser.destroy?.();
    }
  }
  const fn = mod.default ?? mod; // pdf-parse v1
  return (await fn(buffer)).text as string;
}

async function listPdfs(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listPdfs(full)));
    else if (e.name.toLowerCase().endsWith('.pdf')) out.push(full);
  }
  return out;
}

function isOther(file: string): boolean {
  const parts = path.relative(SAMPLES, file).toLowerCase().split(path.sep);
  return parts.includes('other') || path.basename(file).toLowerCase().startsWith('other_');
}

function docFreq(docs: Doc[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const d of docs) for (const w of d.words) df.set(w, (df.get(w) ?? 0) + 1);
  return df;
}

async function main() {
  const docs: Doc[] = [];
  for (const file of await listPdfs(SAMPLES)) {
    const name = path.relative(SAMPLES, file);
    try {
      const text = await extractText(await fs.readFile(file));
      if (text.trim().length < 200) {
        console.warn(`skip (almost no text): ${name}`);
        continue;
      }
      docs.push({ name, isOther: isOther(file), words: tokenSet(text) });
    } catch (err) {
      console.warn(`skip (parse failed): ${name} ${(err as Error).message}`);
    }
  }

  const req = docs.filter((d) => !d.isOther);
  const oth = docs.filter((d) => d.isOther);
  console.log(`\n${req.length} requirement docs, ${oth.length} negative docs`);
  if (req.length < 3) {
    console.error('Need at least 3 requirement PDFs.');
    process.exit(1);
  }

  // Score = share of requirement docs containing the word, minus share of negative docs containing it.
  const dfReq = docFreq(req);
  const dfOth = docFreq(oth);
  const ranked = [...dfReq.entries()]
    .map(([word, r]) => {
      const reqShare = r / req.length;
      const othShare = oth.length ? (dfOth.get(word) ?? 0) / oth.length : 0;
      return { word, reqShare, othShare, score: reqShare - othShare };
    })
    .filter((k) => k.reqShare >= MIN_SHARE && k.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP);

  const keywords = ranked.map((k) => k.word);
  const hits = (d: Doc) => keywords.filter((k) => d.words.has(k)).length;

  // minMatches: just above the best negative doc, but never above the weakest requirement doc.
  const reqHits = req.map(hits);
  const othHits = oth.map(hits);
  const lowestReq = Math.min(...reqHits);
  let minMatches = oth.length ? Math.max(...othHits) + 1 : Math.floor(lowestReq * 0.5);
  minMatches = Math.max(3, Math.min(minMatches, lowestReq));

  console.table(
    docs.map((d) => ({
      file: d.name,
      type: d.isOther ? 'other' : 'request',
      hits: hits(d),
      result: hits(d) >= minMatches ? 'accept' : 'reject',
    })),
  );
  console.log(`Keywords (${keywords.length}): ${keywords.join(', ')}`);
  console.log(`minMatches = ${minMatches} (edit it in the JSON if you disagree)`);

  const wrong = docs.filter((d) => (hits(d) >= minMatches) === d.isOther);
  if (wrong.length) console.warn(`\nWARNING: ${wrong.length} sample(s) would be classified wrongly: ${wrong.map((d) => d.name).join(', ')}`);

  await fs.mkdir(path.dirname(OUT), { recursive: true });
  await fs.writeFile(
    OUT,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        sampleCounts: { request: req.length, other: oth.length },
        minMatches,
        keywords,
      },
      null,
      2,
    ),
    'utf8',
  );
  console.log(`\nWritten: ${OUT}  (commit it to git so changes are reviewable)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
