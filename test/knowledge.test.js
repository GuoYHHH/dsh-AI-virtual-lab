import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fsPromises, { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { apply } from '../index.js';
import { backfillReportCandidates, publishWikiRevision, selectContext, writeReportCandidates } from '../lib/knowledge.js';

async function project(t) {
  const dir = await mkdtemp(join(tmpdir(), 'vl-knowledge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { scope: basename(dir), wikiRoot: join(dir, '.virtual-lab', 'wiki') };
}

async function entry({ scope, wikiRoot }, id, fields = {}) {
  const data = { id, title: 'pytest collection', scope, domain: 'deep-learning',
    type: 'experience', status: 'verified', revision: 1, summary: 'pytest collection summary',
    conditions: 'Run from the project root', ...fields };
  const dir = join(wikiRoot, 'pages');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${id}.md`), [
    '---', ...Object.entries(data).map(([key, value]) => `${key}: ${value}`),
    'sources:', '  - .virtual-lab/run.json#gate', '---', '# Historical evidence', '',
  ].join('\n'));
}

const params = { domain: 'deep-learning', role: 'planner', query: 'pytest collection', limit: 9 };

test('missing wiki, empty query and no matching evidence return empty results', async (t) => {
  const { wikiRoot, scope } = await project(t);
  assert.deepEqual(await selectContext({ ...params, wikiRoot }), []);
  await entry({ scope, wikiRoot }, 'test');
  assert.deepEqual(await selectContext({ ...params, wikiRoot, query: '  ' }), []);
  assert.deepEqual(await selectContext({ ...params, wikiRoot, query: 'orchid' }), []);
});

test('generic wording alone does not match unrelated Chinese questions', async (t) => {
  const local = await project(t);
  await entry(local, 'pytest', {
    title: 'pytest 默认闸门需要覆盖目标模块',
    summary: '历史命令执行失败，当前 Python 版本和执行结果见运行记录。',
  });
  const options = { ...params, wikiRoot: local.wikiRoot };
  assert.deepEqual(await selectContext({ ...options, query: '当前 CUDA 工具链的发布版本在哪里？' }), []);
  assert.equal((await selectContext({ ...options, query: 'pytest 当前版本' })).length, 1);
});

test('project, domain and verified status isolate same-name evidence', async (t) => {
  const first = await project(t);
  const second = await project(t);
  await entry(first, 'same', { revision: 2 });
  await entry(second, 'same', { revision: 6 });
  await entry(first, 'foreign', { scope: second.scope });
  await entry(first, 'different-domain', { domain: 'robotics' });
  for (const status of ['draft', 'disputed', 'superseded']) await entry(first, status, { status });
  const selected = await selectContext({ ...params, wikiRoot: first.wikiRoot });
  assert.deepEqual(selected.map(({ id, revision }) => ({ id, revision })), [{ id: 'same', revision: 2 }]);
  assert.deepEqual(selected[0].sources, ['.virtual-lab/run.json#gate']);
  assert.equal(selected[0].conditions, 'Run from the project root');
  assert.equal(selected[0].path, 'pages/same.md');
  assert.equal((await selectContext({ ...params, wikiRoot: second.wikiRoot }))[0].revision, 6);
});

test('role preferences, maximum count and aggregate summary length', async (t) => {
  const local = await project(t);
  const summary = 'pytest '.repeat(170);
  await entry(local, 'a-experience', { summary });
  await entry(local, 'b-experience', { summary });
  await entry(local, 'c-experience', { summary });
  await entry(local, 'decision', { type: 'decision', summary });
  await entry(local, 'source', { type: 'source', summary });
  const opts = { ...params, wikiRoot: local.wikiRoot };
  const selected = await selectContext(opts);
  assert.equal(selected.length, 3);
  assert.equal(selected[0].id, 'decision');
  assert.equal(selected.reduce((length, item) => length + item.summary.length, 0), 3000);
  assert.equal((await selectContext({ ...opts, role: 'reviewer', limit: 1 }))[0].id, 'source');
  assert.deepEqual(await selectContext({ ...opts, limit: 0 }), []);
});

test('report replay preserves identical candidates and writes one file per claim', async (t) => {
  const { wikiRoot } = await project(t);
  await mkdir(wikiRoot, { recursive: true });
  const run = reportRun('vl-first');
  const first = await writeReportCandidates({ wikiRoot, run });
  const file = join(wikiRoot, 'inbox', run.id, 'finding-001.md');
  const initial = await readFile(file, 'utf8');
  assert.deepEqual(await writeReportCandidates({ wikiRoot, run }), first);
  assert.equal(await readFile(file, 'utf8'), initial);
  assert.deepEqual(await readdir(dirname(file)), ['finding-001.md']);
  assert.match(initial, /status: draft/);
  assert.match(initial, /pytest -q/);
  assert.match(initial, /exitCode.*5/);
  assert.match(initial, /test_module.py/);
  assert.match(initial, /review evidence/);
});

test('concurrent submissions from two runs keep separate atomic candidates', async (t) => {
  const { wikiRoot } = await project(t);
  await mkdir(wikiRoot, { recursive: true });
  const first = reportRun('vl-first');
  const second = reportRun('vl-second');
  await Promise.all([first, second, first].map((run) => writeReportCandidates({ wikiRoot, run })));
  assert.deepEqual((await readdir(join(wikiRoot, 'inbox'))).sort(), [first.id, second.id]);
  for (const run of [first, second]) {
    const dir = join(wikiRoot, 'inbox', run.id);
    assert.deepEqual(await readdir(dir), ['finding-001.md']);
    assert.match(await readFile(join(dir, 'finding-001.md'), 'utf8'), new RegExp(run.id));
  }
});

test('lightweight claims without real execution remain pending review', async (t) => {
  const { wikiRoot } = await project(t);
  await mkdir(wikiRoot, { recursive: true });
  const run = reportRun('vl-lightweight');
  run.iterations[0].implement.mode = 'lightweight';
  run.iterations[0].implement.results = 'self-reported execution passed';
  run.iterations[0].execGates = [{ command: 'pytest -q', exitCode: null, skipped: true }];
  await writeReportCandidates({ wikiRoot, run });
  const text = await readFile(join(wikiRoot, 'inbox', run.id, 'finding-001.md'), 'utf8');
  assert.match(text, /status: draft/);
  assert.match(text, /evidenceStatus: pending/);
  assert.match(text, /lightweight/);
});

test('candidate write failure preserves report and allows backfill by run ID', async (t) => {
  const { wikiRoot } = await project(t);
  const cwd = dirname(dirname(wikiRoot));
  const run = reportRun('vl-retry');
  const saved = join(cwd, '.virtual-lab', `${run.id}.json`);
  await mkdir(wikiRoot, { recursive: true });
  await writeFile(saved, JSON.stringify({ cwd, snapshot: run }));
  await writeFile(join(wikiRoot, 'inbox'), 'temporary fault');
  await assert.rejects(backfillReportCandidates({ cwd, runId: run.id }));
  assert.deepEqual(JSON.parse(await readFile(saved, 'utf8')).snapshot.report, run.report);
  await rm(join(wikiRoot, 'inbox'));
  assert.equal((await backfillReportCandidates({ cwd, runId: run.id })).length, 1);
});

test('backfill rejects a saved run copied from a different project', async (t) => {
  const first = await project(t);
  const second = await project(t);
  const cwd = dirname(dirname(first.wikiRoot));
  const run = reportRun('vl-foreign');
  await mkdir(first.wikiRoot, { recursive: true });
  await writeFile(join(cwd, '.virtual-lab', `${run.id}.json`),
    JSON.stringify({ snapshot: run, cwd: dirname(dirname(second.wikiRoot)) }));
  await assert.rejects(backfillReportCandidates({ cwd, runId: run.id }), /其他项目/);
});

test('an incomplete batch can be replayed after a claim path is repaired', async (t) => {
  const { wikiRoot } = await project(t);
  const run = reportRun('vl-partial');
  run.report.findings.push('another documented observation');
  const dir = join(wikiRoot, 'inbox', run.id);
  const blocked = join(dir, 'finding-002.md');
  await mkdir(blocked, { recursive: true });
  await assert.rejects(writeReportCandidates({ wikiRoot, run }));
  const first = join(dir, 'finding-001.md');
  const before = await readFile(first, 'utf8');
  await rm(blocked, { recursive: true });
  assert.equal((await writeReportCandidates({ wikiRoot, run })).length, 2);
  assert.equal(await readFile(first, 'utf8'), before);
  assert.match(await readFile(blocked, 'utf8'), /another documented observation/);
});

function reportRun(id) {
  return {
    id, phase: 'done', cwd: 'project',
    brief: { domainId: 'deep-learning' },
    report: { findings: ['pytest collection failed'] },
    iterations: [{
      n: 1,
      implement: { mode: 'worker', results: 'artifact created', files: ['test_module.py'] },
      execGates: [{ id: 'pytest', command: 'pytest -q', exitCode: 5, passed: false }],
      review: { verdict: 'revise', summary: 'review evidence' },
    }],
  };
}

test('publication compares the reviewed revision and preserves both files on conflict', async (t) => {
  const local = await project(t);
  await entry(local, 'same');
  const currentFile = 'pages/same.md';
  const current = join(local.wikiRoot, currentFile);
  const before = await readFile(current, 'utf8');
  const expectedSha256 = createHash('sha256').update(before).digest('hex');
  const candidate = before.replace('status: verified', 'status: draft').replace('revision: 1', 'revision: 2') +
    '\n[原始记录](../../../vl-first.json)\n';
  const proposalFile = 'inbox/vl-first/finding-001.md';
  const proposal = join(local.wikiRoot, proposalFile);
  await mkdir(dirname(proposal), { recursive: true });
  await writeFile(proposal, candidate);
  const options = { wikiRoot: local.wikiRoot, currentFile, expectedRevision: 1,
    expectedSha256, proposalFile, reviewer: 'maintainer' };
  await writeFile(current, before + '\nManual edit.\n');
  const conflict = await publishWikiRevision(options);
  assert.equal(conflict.ok, false);
  assert.match(await readFile(current, 'utf8'), /Manual edit/);
  assert.equal(await readFile(proposal, 'utf8'), candidate);
  assert.equal((await selectContext({ ...params, wikiRoot: local.wikiRoot }))[0].revision, 1);

  await writeFile(current, before);
  const published = await publishWikiRevision(options);
  assert.deepEqual(published, { ok: true, path: 'pages/same.r2.md' });
  assert.match(await readFile(join(local.wikiRoot, published.path), 'utf8'), /\(\.\.\/\.\.\/vl-first\.json\)/);
  assert.equal(await readFile(current, 'utf8'), before);
  assert.equal(await readFile(proposal, 'utf8'), candidate);
  assert.equal((await selectContext({ ...params, wikiRoot: local.wikiRoot }))[0].revision, 2);
  assert.equal((await publishWikiRevision(options)).ok, false);
});

test('a differently named manual revision at publication time is preserved for merge', async (t) => {
  const local = await project(t);
  await entry(local, 'same');
  const currentFile = 'pages/same.md';
  const baseline = await readFile(join(local.wikiRoot, currentFile), 'utf8');
  const proposalFile = 'inbox/vl-first/finding-001.md';
  const proposal = join(local.wikiRoot, proposalFile);
  const nextRevision = baseline.replace('revision: 1', 'revision: 2');
  await mkdir(dirname(proposal), { recursive: true });
  await writeFile(proposal, nextRevision.replace('status: verified', 'status: draft'));
  const manual = join(local.wikiRoot, 'pages', 'manual-r2.md');
  const originalLink = fsPromises.link;
  const linkMock = t.mock.method(fsPromises, 'link', async (from, to) => {
    await writeFile(manual, nextRevision + '\nManual revision.\n');
    return originalLink(from, to);
  });
  syncBuiltinESMExports();
  let result;
  try {
    result = await publishWikiRevision({ wikiRoot: local.wikiRoot, currentFile, expectedRevision: 1,
      expectedSha256: createHash('sha256').update(baseline).digest('hex'), proposalFile, reviewer: 'maintainer' });
  } finally {
    linkMock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(result.ok, false);
  assert.match(await readFile(manual, 'utf8'), /Manual revision/);
  assert.match(await readFile(join(local.wikiRoot, result.conflictPath), 'utf8'), /revision: 2/);
  assert.equal((await selectContext({ ...params, wikiRoot: local.wikiRoot }))[0].path, 'pages/manual-r2.md');
});


test('a disputed newer revision suppresses older revisions but keeps the evidence files', async (t) => {
  const local = await project(t);
  await entry(local, 'same');
  const prior = join(local.wikiRoot, 'pages', 'same.md');
  const current = (await readFile(prior, 'utf8')).replace('status: verified', 'status: disputed')
    .replace('revision: 1', 'revision: 2');
  await writeFile(join(local.wikiRoot, 'pages', 'same.r2.md'), current);
  assert.deepEqual(await selectContext({ ...params, wikiRoot: local.wikiRoot }), []);
  assert.match(await readFile(prior, 'utf8'), /run\.json#gate/);
});

test('plugin saves a readable report before candidate failure and supports replay', async (t) => {
  const { scope, wikiRoot } = await project(t);
  const cwd = dirname(dirname(wikiRoot));
  await mkdir(wikiRoot, { recursive: true });
  await entry({ scope, wikiRoot }, 'saved-knowledge');
  const blocker = join(wikiRoot, 'inbox');
  await writeFile(blocker, 'temporary fault');
  let transientRenameFailures = 0;
  const originalRename = fsPromises.rename;
  const renameMock = t.mock.method(fsPromises, 'rename', async (from, to) => {
    if (dirname(to) === dirname(wikiRoot) && transientRenameFailures < 2) {
      transientRenameFailures += 1;
      throw Object.assign(new Error('temporary snapshot lock'), { code: 'EPERM' });
    }
    return originalRename(from, to);
  });
  syncBuiltinESMExports();
  t.after(() => {
    renameMock.mock.restore();
    syncBuiltinESMExports();
  });
  let tool;
  const lessonInputs = [];
  const dispose = apply({
    tools: { register: (value) => { tool = value; } },
    workingDirectory: { defaultDirectory: cwd },
    llm: { async *stream({ messages }) {
      lessonInputs.push(messages[0].content[0].text);
      yield { type: 'text-delta', text: JSON.stringify({
        summary: 'reviewed report', findings: ['recorded test'], results: 'worker self-report',
      }) };
    } },
    subprocess: { spawn: () => ({ done: Promise.resolve({ exitCode: 0 }) }) },
  }, { exposeHttp: false, llm: { provider: 'test', model: 'test' },
    requireDirectionGate: false, requirePlanGate: false });
  t.after(dispose);
  const exec = { agent: { id: 'knowledge-integration-test' } };
  const started = await tool.execute({ action: 'start', goal: 'pytest collection',
    domain: 'deep-learning', maxIterations: 1 }, exec);
  assert.equal(started.ok, true);
  assert.equal(transientRenameFailures, 2);
  const snapshotFile = join(cwd, '.virtual-lab', `${started.runId}.json`);
  let snapshot;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const status = await tool.execute({ action: 'status' }, exec);
    if (status.message.includes('候选经验写入失败')) {
      snapshot = JSON.parse(await readFile(snapshotFile, 'utf8')).snapshot;
      if (snapshot.events.some((event) => event.text.includes('候选经验写入失败'))) break;
    }
    await delay(23);
  }
  assert(snapshot?.events.some((event) => event.text.includes('候选经验写入失败')),
    JSON.stringify({ phase: snapshot?.phase, events: snapshot?.events.slice(-3) }));
  assert.equal(snapshot.phase, 'done');
  assert.equal(snapshot.report.summary, 'reviewed report');
  assert.equal(snapshot.iterations[0].implement.mode, 'lightweight');
  const reportInput = lessonInputs.find((message) => message.includes('"findings"'));
  assert.match(reportInput, /C 自述（lightweight）：worker self-report/);
  assert.match(reportInput, /执行器观测：/);
  await rm(blocker);
  const replay = await tool.execute({ action: 'backfill', runId: started.runId }, exec);
  assert.equal(replay.ok, true);
  assert.doesNotMatch((await tool.execute({ action: 'status' }, exec)).message, /候选经验写入失败/);
  const candidate = await readFile(join(wikiRoot, 'inbox', started.runId, 'finding-001.md'), 'utf8');
  assert.match(candidate, /status: draft/);
  assert.match(candidate, /"implementationMode": "lightweight"/);
  assert.match(candidate, /evidenceStatus: pending/);

  const savedPage = join(wikiRoot, 'pages', 'saved-knowledge.md');
  await writeFile(savedPage, (await readFile(savedPage, 'utf8')).replace('status: verified', 'status: disputed'));
  assert.deepEqual(await selectContext({ ...params, wikiRoot }), []);
  const oldSnapshot = JSON.parse(await readFile(snapshotFile, 'utf8')).snapshot;
  const original = oldSnapshot.knowledgeUsage.find(({ phase }) => phase === 'plan').items[0];
  assert.equal(original.revision, 1);
  assert.equal(original.path, 'pages/saved-knowledge.md');
  assert.deepEqual(original.sources, ['.virtual-lab/run.json#gate']);
  assert.equal(original.summary, 'pytest collection summary');
});



