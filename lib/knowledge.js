import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readdir, readFile, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';

const PUBLISHED_DIRS = new Set(['sources', 'pages', 'skills', 'memory']);
const ROLE_TYPES = {
  principal: ['decision', 'constraint', 'method', 'topic'],
  planner: ['decision', 'constraint', 'method', 'experience'],
  coder: ['skill', 'experience', 'method'],
  critic: ['limitation', 'source', 'experience'],
  reviewer: ['source', 'limitation', 'experience'],
};
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const COMMON_WORDS = new Set([
  '当前', '历史', '当前的', '项目', '使用', '执行', '记录', '版本',
  '步骤', '结果', '问题', '什么', '哪些', '哪个', '哪里', '如何', '是否', '最近',
  'the', 'with', 'for', 'and', 'what', 'when', 'where', 'how', 'which', 'current',
]);

function keywords(value) {
  const words = new Set();
  for (const piece of value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (/\p{Script=Han}/u.test(piece)) {
      for (const { segment, isWordLike } of segmenter.segment(piece)) {
        if (isWordLike && segment.length > 1 && !COMMON_WORDS.has(segment)) words.add(segment);
      }
    } else if (piece.length > 1 && !COMMON_WORDS.has(piece)) {
      words.add(piece);
    }
  }
  return words;
}

function scalar(value) {
  return value.trim().replace(/^(["'])(.*)\1$/, '$2');
}

// Supported Obsidian frontmatter is flat scalars and simple block lists.
function readEntry(text) {
  const frontmatter = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!frontmatter) return null;
  const fields = new Map();
  let key;
  for (const line of frontmatter[1].split(/\r?\n/)) {
    const field = line.match(/^([A-Za-z][\w-]*):[ \t]*(.*)$/);
    const item = line.match(/^[ \t]+-[ \t]+(.+)$/);
    if (field) {
      key = field[1];
      fields.set(key, field[2] ? [scalar(field[2])] : []);
    } else if (item && key) {
      fields.get(key).push(scalar(item[1]));
    }
  }
  const field = (name) => fields.get(name)?.[0] ?? '';
  const body = text.slice(frontmatter[0].length);
  const revision = Number(field('revision'));
  const id = field('id');
  const title = field('title');
  const status = field('status');
  if (!id || !title || !status || !Number.isSafeInteger(revision) || revision < 1) return null;
  const summary = field('summary') || body.split(/^## /m)[0]
    .replace(/^# .+$/gm, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
  const conditions = field('conditions') || body.match(/^\*\*复用条件\*\*[ \t　]*(.+)$/m)?.[1]?.trim() || '';
  return {
    id, title, revision, status, summary, conditions,
    scope: field('scope'),
    type: field('type'),
    domains: [field('domain'), ...(fields.get('appliesToDomains') ?? [])],
    sources: (fields.get('sources') ?? []).filter(Boolean),
    tags: fields.get('tags') ?? [],
  };
}

async function* pages(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* pages(path);
    if (entry.isFile() && entry.name.endsWith('.md')) yield path;
  }
}

function matchScore(words, entry) {
  const heading = keywords([entry.title, entry.id, ...entry.tags].join(' '));
  const body = keywords([entry.summary, entry.conditions].join(' '));
  let score = 0;
  for (const word of words) {
    if (heading.has(word)) score += 3;
    else if (body.has(word)) score += 1;
  }
  return score;
}

async function latestEntries(root, scope) {
  const dirs = await readdir(root, { withFileTypes: true });
  const current = new Map();
  for (const dir of dirs.filter((item) => item.isDirectory() && PUBLISHED_DIRS.has(item.name))) {
    for await (const file of pages(join(root, dir.name))) {
      const entry = readEntry(await readFile(file, 'utf8'));
      if (!entry || entry.scope !== scope || entry.status === 'draft') continue;
      const previous = current.get(entry.id);
      if (!previous || previous.revision < entry.revision) {
        current.set(entry.id, { ...entry, path: relative(root, file).split(sep).join('/'), conflict: false });
      } else if (previous.revision === entry.revision) {
        previous.conflict = true;
      }
    }
  }
  return current;
}

export async function selectContext({ wikiRoot, domain, role, query, limit = 3 } = {}) {
  const words = keywords(String(query ?? ''));
  const count = Number.isFinite(limit) ? Math.max(0, Math.min(3, Math.floor(limit))) : 3;
  if (!wikiRoot || !domain || !words.size || count === 0) return [];
  const path = resolve(wikiRoot);
  const root = await projectWiki(path);
  if (!root) return [];
  const current = await latestEntries(root, basename(dirname(dirname(path))));
  const preferences = ROLE_TYPES[role] ?? [];
  const matches = [];
  for (const entry of current.values()) {
    if (entry.conflict || entry.status !== 'verified' || !entry.domains.includes(domain) ||
        !entry.sources.length || !entry.summary) continue;
    const score = matchScore(words, entry);
    const priority = preferences.indexOf(entry.type);
    if (score > 0) matches.push({ entry, score, priority: priority === -1 ? preferences.length : priority });
  }
  matches.sort((a, b) => b.score - a.score || a.priority - b.priority ||
    a.entry.id.localeCompare(b.entry.id));

  let remaining = 3000;
  const selected = [];
  for (const { entry } of matches.slice(0, count)) {
    if (remaining === 0) break;
    const { id, revision, title, sources, path, conditions } = entry;
    const summary = entry.summary.slice(0, remaining);
    remaining -= summary.length;
    selected.push({ id, revision, title, summary, sources, path, conditions });
  }
  return selected;
}

const RUN_ID = /^vl-[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function projectWiki(root) {
  const project = dirname(dirname(root));
  let actual;
  try {
    actual = await realpath(root);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (actual !== join(await realpath(project), basename(dirname(root)), basename(root))) {
    throw new Error('知识库路径指向项目之外或经过知识库目录链接');
  }
  return actual;
}

async function directoryInside(parent, name) {
  const path = join(parent, name);
  await mkdir(path, { recursive: true });
  if (await realpath(path) !== path) throw new Error('知识库写入目录经过链接');
  return path;
}

// A hard link publishes the fully written file without replacing an existing candidate.
async function createOnce(path, content, canPublish = async () => true) {
  const temp = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  const handle = await open(temp, 'wx');
  try {
    try {
      await handle.writeFile(content, 'utf8');
    } finally {
      await handle.close();
    }
    if (!await canPublish()) return false;
    try {
      await link(temp, path);
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST' || !(await lstat(path)).isFile()) throw error;
      return false;
    }
  } finally {
    await rm(temp, { force: true });
  }
}

export async function writeReportCandidates({ wikiRoot, run }) {
  if (!run?.report?.findings?.length) return [];
  if (!RUN_ID.test(run.id)) throw new Error('无效的运行 ID');
  const root = await projectWiki(resolve(wikiRoot));
  if (!root) return [];
  const inbox = await directoryInside(root, 'inbox');
  const dir = await directoryInside(inbox, run.id);
  const rounds = (run.iterations ?? []).map((round) => ({
    iteration: round.n,
    implementationMode: round.implement?.mode ?? 'unknown',
    reviewMode: round.review?.mode ?? 'unknown',
    reportedResults: round.implement?.results ?? '',
    reportedArtifacts: round.implement?.files ?? [],
    reportedCommands: round.implement?.commands ?? [],
    observedGates: (round.execGates ?? []).filter((gate) => !gate.skipped && Number.isInteger(gate.exitCode)),
    review: round.review ?? null,
    critique: round.critique?.issues ?? [],
  }));
  const snapshot = `.virtual-lab/${run.id}.json`;
  const hasExecution = rounds.some((round) => round.observedGates.length);
  const files = [];
  for (const [index, claim] of run.report.findings.entries()) {
    const claimId = `finding-${String(index + 1).padStart(3, '0')}`;
    const filename = `${claimId}.md`;
    const details = {
      claim,
      cwd: run.cwd ?? null,
      reportArtifacts: run.report.artifacts ?? [],
      rounds,
    };
    await createOnce(join(dir, filename), [
      '---',
      `id: ${run.id}-${claimId}`,
      `title: "${run.id} ${claimId}"`,
      'type: experience',
      `scope: ${JSON.stringify(basename(dirname(dirname(resolve(wikiRoot)))))}`,
      `domain: ${JSON.stringify(run.brief?.domainId ?? 'general-cs')}`,
      'status: draft',
      'revision: 1',
      'evidenceStatus: pending',
      `executionAvailability: ${hasExecution ? 'run-recorded' : 'none'}`,
      'sources:',
      `  - ${snapshot}#snapshot.report.findings[${index}]`,
      'review: 待维护者核对',
      '---',
      '',
      `# ${run.id} / ${claimId}`,
      '',
      `[原始运行快照](../../../${run.id}.json)`,
      '',
      'observedGates 为执行器记录。reported 字段为角色报告。每条主张与各轮证据的关系待维护者核对。',
      '',
      '\x60\x60\x60json',
      JSON.stringify(details, null, 2),
      '\x60\x60\x60',
      '',
    ].join('\n'));
    files.push(`inbox/${run.id}/${filename}`);
  }
  return files;
}

export async function backfillReportCandidates({ cwd, runId }) {
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) throw new Error('无效的运行 ID');
  const project = await realpath(cwd);
  const root = join(project, '.virtual-lab');
  const file = join(root, `${runId}.json`);
  if (await realpath(file) !== file) throw new Error('运行快照路径经过链接');
  const { snapshot, cwd: originalCwd } = JSON.parse(await readFile(file, 'utf8'));
  if (snapshot?.id !== runId || !snapshot.report) throw new Error('未找到该运行的已保存报告');
  if (originalCwd && await realpath(originalCwd) !== project) throw new Error('运行快照来自其他项目');
  return writeReportCandidates({ wikiRoot: join(root, 'wiki'), run: { ...snapshot, cwd: originalCwd ?? cwd } });
}

function rebaseLinks(body, oldPath) {
  return body.replace(/\]\(([^\s)]+)\)/g, (linkText, target) => {
    if (/^(?:#|\/|[a-z][a-z0-9+.-]*:)/i.test(target)) return linkText;
    // Use an absolute virtual root to keep links to project files above the vault.
    const origin = '/project/.virtual-lab/wiki';
    const absolute = posix.resolve(origin, posix.dirname(oldPath), target);
    return `](${posix.relative(`${origin}/pages`, absolute)})`;
  });
}

export async function publishWikiRevision({
  wikiRoot, currentFile, expectedRevision, expectedSha256, proposalFile, reviewer,
}) {
  const isUpdate = Number.isSafeInteger(expectedRevision) && expectedRevision > 0;
  if ((!isUpdate && expectedRevision !== 0) ||
      (isUpdate && (!/^pages\/[a-z0-9._-]+\.md$/i.test(currentFile ?? '') ||
                    !/^[a-f0-9]{64}$/.test(expectedSha256 ?? ''))) ||
      !/^inbox\/vl-[a-z0-9-]+\/[a-z0-9._-]+\.md$/i.test(proposalFile ?? '') ||
      typeof reviewer !== 'string' || !reviewer.trim()) {
    throw new Error('发布参数缺少草稿、基准版本或复核人');
  }
  const root = await projectWiki(resolve(wikiRoot));
  if (!root) throw new Error('项目没有 Wiki');
  const scope = basename(dirname(dirname(resolve(wikiRoot))));
  const proposalPath = join(root, proposalFile);
  if (await realpath(proposalPath) !== proposalPath) throw new Error('草稿路径经过链接');
  const proposal = await readFile(proposalPath, 'utf8');
  const revised = readEntry(proposal);
  if (revised?.scope !== scope || revised.status !== 'draft' ||
      !/^[a-z0-9][a-z0-9-]*$/.test(revised.id) || revised.revision !== expectedRevision + 1 ||
      !revised.domains[0] || !revised.sources.length || !revised.summary) {
    throw new Error('草稿必须包含目标条目 ID、下一修订号、项目、领域、摘要与来源');
  }

  const conflict = { ok: false, reason: 'revision-conflict', currentFile, proposalFile };
  const baseMatches = async () => {
    if (!isUpdate) return true;
    const currentPath = join(root, currentFile);
    if (await realpath(currentPath).catch(() => null) !== currentPath) return false;
    const bytes = await readFile(currentPath).catch(() => null);
    return Boolean(bytes && createHash('sha256').update(bytes).digest('hex') === expectedSha256);
  };
  const revisionMatches = async (path, revision) => {
    const latest = (await latestEntries(root, scope)).get(revised.id);
    return path ? latest?.path === path && !latest.conflict && latest.revision === revision : !latest;
  };
  const canPublish = async () => await baseMatches() &&
    await revisionMatches(isUpdate ? currentFile : null, expectedRevision);
  if (!await canPublish()) return conflict;

  const heading = proposal.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  const fields = heading[1].split(/\r?\n/)
    .filter((line) => !/^(?:status|review):/.test(line));
  const published = ['---', ...fields, 'status: verified',
    `review: ${JSON.stringify(reviewer.trim())}`, '---',
    rebaseLinks(proposal.slice(heading[0].length), proposalFile)].join('\n');
  const dir = await directoryInside(root, 'pages');
  const filename = `${revised.id}.r${revised.revision}.md`;
  const path = join(dir, filename);
  if (!await createOnce(path, published, canPublish)) return conflict;
  const publishedPath = `pages/${filename}`;
  if (!(await baseMatches() && await revisionMatches(publishedPath, revised.revision))) {
    const conflictPath = posix.join(posix.dirname(proposalFile), `${revised.id}.${randomUUID()}.conflict.md`);
    await rename(path, join(root, conflictPath));
    return { ...conflict, conflictPath };
  }
  return { ok: true, path: publishedPath };
}



