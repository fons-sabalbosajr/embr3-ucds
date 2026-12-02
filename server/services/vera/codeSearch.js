// ---------------------------------------------------------------------------
// VERA reads E-Universe's own source files — for the Developer only
// (2 Dec 2026).
//
// "How do I make the ECC show 5 pages?", "why does the duplicate check miss
// RO3-…?", "where is the Register intake approved?" — answered from the code
// that does it, with the file and line, instead of from the help articles
// alone. The source is indexed in memory (re-read every few minutes), split
// into short passages, and the passages that best match the question are
// handed to the model with their path and line numbers.
//
// What is never read: .env files and anything else outside the source
// folders below — node_modules, uploads, scans, backups, data, the local
// docs/ (NAS and network notes), PowerShell credential helpers. Every passage
// goes through the guardrails' secret screen before it leaves the server,
// and one that looks like VERA's own instructions is dropped. The repository
// is the one on GitHub; no record, document or setting value is in it.
//
// Nobody but the Developer is given a passage: the caller checks the role,
// and so does codeFor().
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
// Folders read, relative to the repository root.
const INCLUDE = ['server', 'front-end/src', 'front-end/public/sw.js'];
// tests: they repeat the words of every feature and drown the code itself.
const SKIP_DIR = new Set(['node_modules', 'uploads', 'pdfuploads', 'tmp', 'backups', 'data', 'fonts', '.git', 'dist', 'coverage', '.vite', '.vitest-cache', 'docs', 'reports', 'tests']);
const EXT = new Set(['.js', '.jsx', '.mjs', '.cjs', '.sql']);
// knowledge.js is the help library, already given to VERA as KNOWLEDGE.
const SKIP_FILE = /(^|[\\/])\.env|\.(pem|key|pfx|p12)$|credWrite|secrets?\.json$|[\\/]vera[\\/]knowledge\.js$/i;

// The office's words for things, and the names the code gives them.
const EXPAND = {
  page: ['page', 'limit', 'preview', 'pdf', 'viewing'],
  pdf: ['pdf', 'viewing', 'preview'],
  approve: ['decide', 'approved', 'decision'],
  approved: ['decide', 'decision'],
  decline: ['decide', 'declined'],
  upload: ['upload', 'filing', 'file', 'scan'],
  uploaded: ['upload', 'filing'],
  duplicate: ['duplicate', 'clash', 'dupe'],
  count: ['count', 'tally'],
  register: ['register', 'ucds'],
  notification: ['notify', 'notice', 'push'],
  notice: ['notify', 'notice'],
  bell: ['notification', 'action', 'item'],
  login: ['login', 'session', 'sign'],
  password: ['password', 'reset'],
  nas: ['nas', 'share', 'bridge'],
  slow: ['timing', 'slow', 'cache'],
  portal: ['portal', 'request'],
  vera: ['vera', 'assistant'],
};
const MAX_FILE_BYTES = 400 * 1024;
const CHUNK_LINES = 40;
const STEP_LINES = 30;
const REFRESH_MS = 10 * 60 * 1000;

// Words in every file that say nothing about what a passage does.
const STOP = new Set(
  'const let var function return await async require module exports export import from default new this true false null undefined else case break continue throw try catch finally typeof instanceof void delete class extends super static get set of in for while do switch the and for with that are was not you can its has have will into when what which then than only also each one all any but use used uses using how why does where is are be to a an or if on by it we our us me my i do did done get got make makes'
    .split(' ')
);

/** Words of a text or a passage: identifiers split at camelCase and underscores, lowercased. */
function wordsOf(text) {
  return String(text || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w))
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

let index = null; // { builtAt, chunks: [{ file, from, to, text, tf: Map, len }], df: Map, avgLen }

function walk(rel, out) {
  const abs = path.join(ROOT, rel);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    return;
  }
  if (stat.isFile()) {
    if (EXT.has(path.extname(abs)) && !SKIP_FILE.test(rel) && stat.size <= MAX_FILE_BYTES) out.push(rel);
    return;
  }
  for (const name of fs.readdirSync(abs)) {
    if (SKIP_DIR.has(name) || name.startsWith('.')) continue;
    walk(path.join(rel, name), out);
  }
}

function build() {
  const files = [];
  for (const rel of INCLUDE) walk(rel, files);
  const chunks = [];
  const df = new Map();
  for (const rel of files) {
    let lines;
    try {
      lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/);
    } catch {
      continue;
    }
    const file = rel.split(path.sep).join('/');
    const pathWords = wordsOf(file);
    for (let i = 0; i < lines.length; i += STEP_LINES) {
      const slice = lines.slice(i, i + CHUNK_LINES);
      const text = slice.join('\n');
      if (!text.trim()) continue;
      const tf = new Map();
      for (const w of [...wordsOf(text), ...pathWords, ...pathWords]) tf.set(w, (tf.get(w) || 0) + 1);
      for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1);
      chunks.push({ file, from: i + 1, to: i + slice.length, text, tf, len: [...tf.values()].reduce((a, b) => a + b, 0) });
      if (i + CHUNK_LINES >= lines.length) break;
    }
  }
  const avgLen = chunks.reduce((s, c) => s + c.len, 0) / Math.max(chunks.length, 1);
  index = { builtAt: Date.now(), files: files.length, chunks, df, avgLen };
  return index;
}

function current() {
  if (!index || Date.now() - index.builtAt > REFRESH_MS) build();
  return index;
}

/** The passages that best match a question, best first (BM25 over the words, one or two per file). */
function search(question, { limit = 5, perFile = 2, hint = '' } = {}) {
  const idx = current();
  const asked = [...new Set(wordsOf(question))];
  // The question's own words, and the code's names for them (counted half).
  // The help article that matched names the setting and the screen: its words help too.
  const extra = new Set([...asked.flatMap((w) => EXPAND[w] || []), ...wordsOf(hint)].filter((w) => !asked.includes(w)));
  const terms = [...asked, ...extra];
  if (!terms.length) return [];
  const N = idx.chunks.length;
  const k1 = 1.2;
  const b = 0.75;
  const scored = [];
  for (const c of idx.chunks) {
    let score = 0;
    let hit = 0;
    for (const t of terms) {
      const f = c.tf.get(t);
      if (!f) continue;
      hit += 1;
      const n = idx.df.get(t) || 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += (extra.has(t) ? 0.5 : 1) * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * c.len) / idx.avgLen)));
    }
    // A passage matching more of the question's words beats one matching a single rare word.
    if (hit) scored.push({ c, score: score * (0.5 + hit / terms.length) });
  }
  scored.sort((x, y) => y.score - x.score);
  const out = [];
  const perFileCount = new Map();
  for (const { c, score } of scored) {
    const n = perFileCount.get(c.file) || 0;
    if (n >= perFile) continue;
    perFileCount.set(c.file, n + 1);
    out.push({ file: c.file, from: c.from, to: c.to, text: c.text, score });
    if (out.length >= limit) break;
  }
  return out;
}

// A question for the code: how something works, where it is, why it fails, what to change.
const CODE_RE =
  /\b(code|codes|file|files|function|route|endpoint|api|bug|bugs|error|errors|fix|fixes|fixing|why|how\s+(does|do|can|to|is)|where\s+(is|are|does)|setting|settings|config\w*|implement\w*|logic|collection|schema|component|screen|page|pages|limit|change|adjust|increase|decrease|enable|disable|works?|broken|fail\w*|problem\w*|issue\w*|wrong|modify|edit|add|remove|rename|feature)\b/i;

const wantsCode = (message) => CODE_RE.test(String(message || ''));

/**
 * The CODE block for the Developer's question: passages with their path and
 * line numbers, secrets screened. Null for anyone else, or when nothing matches.
 */
// About 3,000 tokens of code at most per question; a long line is cut, not the passage.
const LINE_MAX = 220;

function codeFor(message, { role, budget = 11000, hint = '' } = {}) {
  if (role !== 'developer' || !wantsCode(message)) return null;
  const { screenOutput } = require('./guardrails');
  const hits = search(message, { limit: 8, hint });
  const parts = [];
  const used = { chars: 0, files: new Set() };
  for (const h of hits) {
    const screened = screenOutput(h.text, { realm: 'staff', role: 'developer' });
    if (screened.leaked || !screened.text.trim()) continue;
    const numbered = screened.text
      .split('\n')
      .map((l, i) => `${String(h.from + i).padStart(4)}| ${l.length > LINE_MAX ? `${l.slice(0, LINE_MAX)} …` : l}`)
      .join('\n');
    const block = `--- ${h.file}:${h.from}-${h.to}\n${numbered}`;
    // Too big for what is left: the next, smaller passage may still fit.
    if (used.chars + block.length > budget) continue;
    parts.push(block);
    used.chars += block.length;
    used.files.add(h.file);
    if (parts.length >= 5) break;
  }
  if (!parts.length) return null;
  return { text: parts.join('\n\n'), files: [...used.files], indexed: current().files };
}

module.exports = { wordsOf, search, codeFor, wantsCode, build, ROOT };
