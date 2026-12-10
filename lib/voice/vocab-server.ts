import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { spokenForms, type VoiceVocabEntry } from '@/lib/voice/vocab';

const CACHE_TTL_MS = 60_000;
const MAX_FILES = 800;
const MAX_ENTRIES = 3000;
const SYMBOL_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py']);

const cache = new Map<string, { at: number; entries: VoiceVocabEntry[] }>();

export function buildVoiceLexicon(cwd: string): VoiceVocabEntry[] {
  const root = path.resolve(cwd);
  const cached = cache.get(root);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.entries;

  const terms = new Set<string>();
  for (const file of gitLines(root, ['ls-files']).slice(0, MAX_FILES)) {
    for (const part of file.split(/[\\/]/)) addTerm(terms, part);
    if (SYMBOL_EXTENSIONS.has(path.extname(file))) {
      collectSymbols(root, file, terms);
    }
  }
  for (const branch of gitLines(root, ['branch', '--all'])) {
    addTerm(terms, branch.replace(/^[\s*]+/, '').replace(/^remotes\//, ''));
  }
  collectPackageTerms(root, terms);
  collectEnvExampleTerms(root, terms);

  const entries = [...terms]
    .filter((term) => term.length >= 3)
    .slice(0, MAX_ENTRIES)
    .map((term) => ({ term, spoken: spokenForms(term) }))
    .filter((entry) => entry.spoken.length);
  cache.set(root, { at: Date.now(), entries });
  return entries;
}

function addTerm(terms: Set<string>, value: string): void {
  const clean = value.trim();
  if (!clean || clean.length > 80) return;
  if (/^[a-z]{1,2}$/i.test(clean)) return;
  terms.add(clean);
}

function gitLines(cwd: string, args: string[]): string[] {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 2_000,
      maxBuffer: 2 * 1024 * 1024,
    }).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function collectSymbols(root: string, relative: string, terms: Set<string>): void {
  try {
    const filePath = path.join(root, relative);
    const text = fs.readFileSync(filePath, 'utf8').slice(0, 256 * 1024);
    const patterns = [
      /\bexport\s+(?:async\s+)?(?:const|function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g,
      /\b(?:def|class)\s+([A-Za-z_][\w]*)/g,
    ];
    for (const pattern of patterns) {
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(text))) addTerm(terms, match[1]);
    }
  } catch {
    // Lexicon quality is opportunistic; unreadable files are ignored.
  }
}

function collectPackageTerms(root: string, terms: Set<string>): void {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      const deps = pkg?.[section];
      if (!deps || typeof deps !== 'object') continue;
      for (const dep of Object.keys(deps)) addTerm(terms, dep);
    }
  } catch {
    // package.json is optional.
  }
}

function collectEnvExampleTerms(root: string, terms: Set<string>): void {
  try {
    const text = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const key = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=/)?.[1];
      if (key) addTerm(terms, key);
    }
  } catch {
    // .env.example is optional.
  }
}
