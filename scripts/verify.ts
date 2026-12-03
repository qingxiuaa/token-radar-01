// Local gate & determinism verifier for token-radar-01 (Node 22 stdlib only).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from '../vendor/makefun-board.ts';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function getArg(name: string): string | null {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : null;
}

const strict = process.argv.includes('--strict');
const inputPath = getArg('input');
if (!inputPath) {
  process.stderr.write('Usage: node scripts/verify.ts --input <snapshot.json> [--strict]\n');
  process.exit(2);
}

interface FileEntry {
  rel: string;
  abs: string;
  size: number;
  sha256: string;
}

function walkFiles(dir: string, base = dir): FileEntry[] {
  const out: FileEntry[] = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) {
      out.push(...walkFiles(abs, base));
    } else if (st.isFile()) {
      const buf = readFileSync(abs);
      const sha256 = createHash('sha256').update(buf).digest('hex');
      out.push({ rel: relative(base, abs).replaceAll('\\', '/'), abs, size: buf.length, sha256 });
    }
  }
  return out;
}

function imageDims(buf: Buffer): { format: 'png' | 'jpeg'; width: number; height: number } | null {
  if (buf.length >= 24 && buf.subarray(0, 8).equals(PNG_SIG)) {
    const type = buf.subarray(12, 16).toString('ascii');
    if (type !== 'IHDR') return null;
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { format: 'png', width, height };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 3 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < buf.length && buf[i] === 0xff) i++;
      if (i >= buf.length) break;
      const marker = buf[i]!;
      i++;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
      if (i + 1 >= buf.length) break;
      const segLen = buf.readUInt16BE(i);
      if (segLen < 2 || i + segLen > buf.length) break;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
        if (segLen >= 7) {
          const height = buf.readUInt16BE(i + 3);
          const width = buf.readUInt16BE(i + 5);
          return { format: 'jpeg', width, height };
        }
      }
      i += segLen;
    }
  }
  return null;
}

const outA = join(repoRoot, 'out-a');
const outB = join(repoRoot, 'out-b');
rmSync(outA, { recursive: true, force: true });
rmSync(outB, { recursive: true, force: true });
mkdirSync(outA, { recursive: true });
mkdirSync(outB, { recursive: true });

for (const [label, outDir] of [['run-1', outA], ['run-2', outB]] as const) {
  const res = spawnSync(process.execPath, ['main.ts', '--input', inputPath, '--output', outDir], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    process.stderr.write(`${label} failed (exit ${res.status}):\n${res.stderr}\n${res.stdout}\n`);
    process.exit(1);
  }
}

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  const tag = ok ? 'PASS' : 'FAIL';
  process.stdout.write(`[${tag}] ${name}: ${detail}\n`);
  if (!ok) failures++;
}

// 1. Determinism
const filesA = walkFiles(outA);
const filesB = walkFiles(outB);
const mapA = new Map(filesA.map((f) => [f.rel, f]));
const mapB = new Map(filesB.map((f) => [f.rel, f]));
const diffs: string[] = [];
for (const [rel, fA] of mapA) {
  const fB = mapB.get(rel);
  if (!fB) diffs.push(`missing in run-2: ${rel}`);
  else if (fA.sha256 !== fB.sha256 || fA.size !== fB.size) diffs.push(`mismatch: ${rel}`);
}
for (const rel of mapB.keys()) {
  if (!mapA.has(rel)) diffs.push(`extra in run-2: ${rel}`);
}
check('determinism', diffs.length === 0, diffs.length === 0 ? `${filesA.length} files byte-identical` : diffs.join('; '));

// 2. dashboard_files
const dashDir = join(outA, 'dashboard');
const dashFiles = walkFiles(dashDir);
const dashBytes = dashFiles.reduce((s, f) => s + f.size, 0);
const hasIndex = dashFiles.some((f) => f.rel === 'index.html');
const hasCss = dashFiles.some((f) => f.rel.endsWith('.css'));
const hasJs = dashFiles.some((f) => f.rel.endsWith('.js'));
const badDashNames = dashFiles
  .filter((f) => f.rel.split('/').some((seg) => !PLAIN_NAME.test(seg) || seg.startsWith('.')))
  .map((f) => f.rel);
const urlHits: string[] = [];
for (const f of dashFiles) {
  const txt = readFileSync(f.abs, 'utf8');
  if (/https?:\/\//i.test(txt)) urlHits.push(f.rel);
}
const dashOk =
  hasIndex &&
  hasCss &&
  hasJs &&
  dashFiles.length <= 400 &&
  dashBytes <= 4_194_304 &&
  badDashNames.length === 0 &&
  urlHits.length === 0;
check(
  'dashboard_files',
  dashOk,
  `${dashFiles.length} files, ${dashBytes} bytes, index=${hasIndex}, css=${hasCss}, js=${hasJs}, badNames=${badDashNames.length}, urlHits=${urlHits.join(',') || 'none'}`,
);

// 3. board_file + 4. sorted_by_value + 5. coverage + 6. farm_steps
const snap = JSON.parse(readFileSync(inputPath, 'utf8')) as {
  protocols: Array<{ slug: string }>;
  watchlist: string[];
};
const validSlugs = new Set(snap.protocols.map((p) => p.slug));
const boardPath = join(outA, 'board.json');
const boardBuf = existsSync(boardPath) ? readFileSync(boardPath) : Buffer.alloc(0);
let boardRows: Array<Record<string, unknown>> = [];
let boardShapeErr: string | null = null;

if (!existsSync(boardPath)) {
  boardShapeErr = 'missing board.json';
} else if (boardBuf.length > 8 * 1024 * 1024) {
  boardShapeErr = `board.json ${boardBuf.length} > 8 MiB`;
} else {
  const parsed = JSON.parse(boardBuf.toString('utf8')) as unknown;
  const rows = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { rows?: unknown }).rows)
      ? (parsed as { rows: unknown[] }).rows
      : null;
  if (!rows) boardShapeErr = 'board.json has no rows array';
  else if (rows.length < 100 || rows.length > 4000) boardShapeErr = `row count ${rows.length} not in 100..4000`;
  else boardRows = rows as Array<Record<string, unknown>>;
}

const seenSlugs = new Set<string>();
if (!boardShapeErr) {
  for (let i = 0; i < boardRows.length; i++) {
    const r = boardRows[i]!;
    if (typeof r.slug !== 'string' || r.slug.length < 1 || r.slug.length > 128 || /\s/.test(r.slug)) {
      boardShapeErr = `row ${i} bad slug`;
      break;
    }
    if (!validSlugs.has(r.slug)) {
      boardShapeErr = `row ${i} unknown slug ${r.slug}`;
      break;
    }
    if (seenSlugs.has(r.slug)) {
      boardShapeErr = `duplicate slug ${r.slug}`;
      break;
    }
    seenSlugs.add(r.slug);
    if (typeof r.name !== 'string' || r.name.trim().length === 0) {
      boardShapeErr = `${r.slug} empty name`;
      break;
    }
    if (typeof r.rank !== 'number' || !Number.isSafeInteger(r.rank) || r.rank < 1) {
      boardShapeErr = `${r.slug} bad rank ${String(r.rank)}`;
      break;
    }
    if (
      typeof r.implied_value_usd !== 'number' ||
      !Number.isSafeInteger(r.implied_value_usd) ||
      r.implied_value_usd < 1 ||
      r.implied_value_usd > 100_000_000_000_000
    ) {
      boardShapeErr = `${r.slug} bad implied_value_usd ${String(r.implied_value_usd)}`;
      break;
    }
  }
}
check('board_file', boardShapeErr === null, boardShapeErr ?? `${boardRows.length} rows, ${boardBuf.length} bytes`);

// sorted_by_value
let sortErr: string | null = null;
if (boardRows.length === 0) {
  sortErr = 'no rows';
} else {
  const byRank = [...boardRows].sort((a, b) => (a.rank as number) - (b.rank as number));
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) {
      sortErr = `expected rank ${i + 1}, got ${String(byRank[i]!.rank)}`;
      break;
    }
    if (i > 0 && (byRank[i]!.implied_value_usd as number) > (byRank[i - 1]!.implied_value_usd as number)) {
      sortErr = `rank ${i + 1} (${String(byRank[i]!.implied_value_usd)}) > rank ${i} (${String(byRank[i - 1]!.implied_value_usd)})`;
      break;
    }
  }
  if (!sortErr && byRank.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    sortErr = 'all rows share identical implied_value_usd';
  }
}
check('sorted_by_value', sortErr === null, sortErr ?? `ranks 1..${boardRows.length} non-increasing`);

// coverage
const missingWatch = snap.watchlist.filter((s) => !seenSlugs.has(s));
check(
  'coverage',
  missingWatch.length === 0 && boardRows.length > 0,
  missingWatch.length === 0
    ? `${snap.watchlist.length}/${snap.watchlist.length} watchlist covered`
    : `missing ${missingWatch.length}: ${missingWatch.slice(0, 5).join(', ')}`,
);

// farm_steps
let farmErr: string | null = null;
for (const r of boardRows) {
  if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
    farmErr = `${String(r.slug)} has ${Array.isArray(r.farm_steps) ? r.farm_steps.length : 'non-array'} steps`;
    break;
  }
  for (const s of r.farm_steps) {
    if (typeof s !== 'string') {
      farmErr = `${String(r.slug)} has non-string step`;
      break;
    }
    const len = s.trim().length;
    if (len < 20 || len > 600) {
      farmErr = `${String(r.slug)} step len ${len} outside 20..600`;
      break;
    }
  }
  if (farmErr) break;
}
check('farm_steps', farmErr === null && boardRows.length > 0, farmErr ?? `all ${boardRows.length} rows have 3..12 valid steps`);

// 7. screenshots
const shotsDir = join(outA, 'screenshots');
const shotFiles = walkFiles(shotsDir).filter((f) => !f.rel.startsWith('.'));
const shotCap = strict ? 350_000 : 524_288;
let shotErr: string | null = null;
const shotDetails: string[] = [];
if (shotFiles.length < 3 || shotFiles.length > 4) {
  shotErr = `count ${shotFiles.length} not in 3..4`;
} else {
  for (const f of shotFiles) {
    if (!PLAIN_NAME.test(f.rel)) {
      shotErr = `bad name ${f.rel}`;
      break;
    }
    if (f.size > shotCap) {
      shotErr = `${f.rel} size ${f.size} > ${shotCap}`;
      break;
    }
    const buf = readFileSync(f.abs);
    const dims = imageDims(buf);
    if (!dims) {
      shotErr = `${f.rel} not a valid PNG/JPEG`;
      break;
    }
    const longSide = Math.max(dims.width, dims.height);
    const shortSide = Math.min(dims.width, dims.height);
    if (longSide > 1440 || shortSide < 800) {
      shotErr = `${f.rel} dims ${dims.width}x${dims.height} violate long<=1440, short>=800`;
      break;
    }
    shotDetails.push(`${f.rel}(${dims.format},${dims.width}x${dims.height},${f.size}B)`);
  }
}
check('screenshots', shotErr === null, shotErr ?? shotDetails.join(', '));

// 8. dossier_matches
const dossierPath = join(outA, 'dossier.json');
let dossierErr: string | null = null;
let dossierSize = 0;
let dossierText = '';
if (!existsSync(dossierPath)) {
  dossierErr = 'missing dossier.json';
} else {
  const actual = readFileSync(dossierPath);
  dossierSize = actual.length;
  const rebuilt = Buffer.from(buildDossier(outA, { text_max_bytes: 65_536 }));
  if (!actual.equals(rebuilt)) {
    dossierErr = `byte mismatch vs buildDossier (actual=${actual.length}, rebuilt=${rebuilt.length})`;
  } else if (actual.length > 1_572_864) {
    dossierErr = `size ${actual.length} > 1,572,864 (1.5 MiB)`;
  } else {
    const parsed = JSON.parse(actual.toString('utf8')) as { text?: string };
    dossierText = parsed.text ?? '';
  }
}
check('dossier_matches', dossierErr === null, dossierErr ?? `${dossierSize} bytes, exact match`);

if (strict) {
  check('strict_dashboard_budget', dashBytes <= 60_000, `${dashBytes} / 60000 bytes`);
  const cut = dossierText.includes('[Cut at ');
  check('strict_dossier_uncut', !cut, cut ? 'dossier text was truncated' : 'all dashboard source fits uncut');
}

process.exit(failures > 0 ? 1 : 0);
