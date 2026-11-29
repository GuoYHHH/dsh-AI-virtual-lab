/**
 * Engine tests with fake executors. Run with:
 *   node --test test/
 *
 * These exercise the state machine, the multi-gate decision and the C<->D loop
 * without touching DSH, an LLM, or the filesystem.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createRun,
  advanceRun,
  approveGate,
  rejectGate,
  stopRun,
  evaluateGates,
  resolveRubric,
  snapshot,
  extractJson,
  normSeverity,
  repairJson,
} from '../lib/engine.js';

/* ------------------------------------------------------------------ */
/* fixtures                                                            */
/* ------------------------------------------------------------------ */

const DOMAIN = {
  id: 'deep-learning',
  label: { zh: '深度学习', en: 'Deep learning' },
  summary: { zh: '测试领域', en: 'test domain' },
  roles: [
    {
      id: 'method',
      title: { zh: '方法学家', en: 'Methodologist' },
      expertise: { zh: 'x', en: 'x' },
      goal: { zh: 'x', en: 'x' },
      role: { zh: 'x', en: 'x' },
    },
    {
      id: 'systems',
      title: { zh: '系统工程师', en: 'Systems engineer' },
      expertise: { zh: 'x', en: 'x' },
      goal: { zh: 'x', en: 'x' },
      role: { zh: 'x', en: 'x' },
    },
    {
      id: 'evaluation',
      title: { zh: '评测专家', en: 'Evaluation expert' },
      expertise: { zh: 'x', en: 'x' },
      goal: { zh: 'x', en: 'x' },
      role: { zh: 'x', en: 'x' },
    },
  ],
  toolchain: [{ name: 'PyTorch', purpose: { zh: 'x', en: 'x' }, url: 'https://pytorch.org' }],
  datasets: [{ name: 'ImageNet', note: { zh: 'x', en: 'x' } }],
  metrics: [{ id: 'acc', label: { zh: '准确率', en: 'Accuracy' }, direction: 'higher' }],
  rubric: [
    { id: 'correctness', weight: 0.25, label: { zh: '正确性', en: 'Correctness' } },
    { id: 'rigor', weight: 0.2, label: { zh: '充分性', en: 'Rigor' } },
    { id: 'reproducibility', weight: 0.2, label: { zh: '可复现', en: 'Reproducibility' } },
    { id: 'significance', weight: 0.2, label: { zh: '显著性', en: 'Significance' } },
    { id: 'novelty', weight: 0.15, label: { zh: '创新性', en: 'Novelty' } },
  ],
  execGates: [{ id: 'unit-tests', label: { zh: '单元测试', en: 'Unit tests' }, command: 'python -m pytest -q' }],
  baseline: { zh: 'baseline', en: 'baseline' },
  risks: [{ zh: 'risk', en: 'risk' }],
};

const RUBRIC = resolveRubric({}, DOMAIN);

/**
 * An executor whose review scores and exec results are scripted per iteration,
 * so the loop's pass/fail behaviour is fully deterministic.
 */
function makeExecutor({ scoresPerIteration, execExit = [0], onCall } = {}) {
  const calls = [];
  let reviewCount = 0;
  const executor = {
    now: () => 1700000000000 + calls.length,
    calls,
    async turn({ agent, phase }) {
      calls.push({ kind: 'turn', phase, tier: agent.tier });
      onCall?.(phase, calls);
      switch (phase) {
        case 'intake':
          return JSON.stringify({
            question: '能否用自监督提升低光照检测召回率？',
            scope: '夜间小目标检测',
            successOracle: '在限定数据集上召回率提升 ≥3 个点',
            outOfScope: ['真实车载部署'],
          });
        case 'direction':
          return JSON.stringify({
            title: '自监督低光照目标检测',
            question: '自监督预训练能否提升夜间召回？',
            hypothesis: ['H1: 对比学习预训练提升特征鲁棒性'],
            successCriteria: ['夜间召回率提升 ≥3 点', '日间性能不下降 >1 点'],
            significance: '安全相关场景',
            extraAgents: [{ title: { zh: '光学专家', en: 'Optics expert' }, expertise: 'x', goal: 'x', role: 'x' }],
          });
        case 'plan':
          return JSON.stringify({
            stages: [{ id: 's1', name: '基线复现', goal: '复现基线', deliverables: ['baseline.py'], exitCriteria: ['跑通'] }],
            approaches: [
              { id: 'a1', name: '对比学习预训练', rationale: '证据最强', risk: '算力大', minimalUnit: '小数据子集' },
              { id: 'a2', name: '数据增强', rationale: '便宜', risk: '收益有限', minimalUnit: '增强管线' },
            ],
            metrics: [{ id: 'recall', label: '夜间召回率', direction: 'higher', target: '+3' }],
            baseline: 'Faster R-CNN',
          });
        case 'critique':
          return JSON.stringify({ issues: [{ severity: 'major', issue: '未做日间回归测试', why: '可能负迁移' }] });
        case 'report':
          return JSON.stringify({
            summary: '完成自监督预训练实验。',
            findings: ['对比学习预训练在夜间召回上有提升'],
            limitations: ['仅在单一数据集验证'],
            nextSteps: ['扩展到多数据集'],
            artifacts: ['train.py'],
          });
        default:
          return '{}';
      }
    },
    async task({ agent, phase }) {
      calls.push({ kind: 'task', phase, tier: agent.tier });
      if (phase === 'implement') {
        return JSON.stringify({
          summary: '实现了对比学习预训练管线',
          files: ['train.py', 'eval.py'],
          commands: [{ command: 'pytest -q', exitCode: 0, note: '' }],
          results: '夜间召回率 0.71',
          blockers: [],
        });
      }
      const idx = Math.min(reviewCount, (scoresPerIteration?.length ?? 1) - 1);
      const scores = scoresPerIteration?.[idx] ?? { correctness: 8, rigor: 8, reproducibility: 8, significance: 8, novelty: 8 };
      reviewCount += 1;
      return JSON.stringify({
        scores,
        defects: scores.correctness < 7 ? [{ severity: 'blocker', file: 'train.py', line: 12, issue: '标签泄漏', fix: '重划分' }] : [],
        verdict: scores.correctness < 7 ? 'revise' : 'pass',
        summary: '审查完成',
      });
    },
    async exec({ command }) {
      calls.push({ kind: 'exec', command });
      const exitCode = execExit[Math.min(reviewCount, execExit.length - 1)];
      return { exitCode, stdout: 'ok', stderr: '' };
    },
  };
  return executor;
}

function deps() {
  return { domain: DOMAIN };
}

test('plan and review prompts carry versioned evidence and persist usage', async () => {
  const run = createRun({ brief: { goal: 'pytest collection', domainId: DOMAIN.id },
    config: { requireDirectionGate: false, requirePlanGate: false }, cwd: '/project' });
  const fake = makeExecutor();
  const inputs = {};
  const requested = [];
  const executor = {
    ...fake,
    turn(input) {
      inputs[input.phase] = input;
      return fake.turn(input);
    },
    task(input) {
      inputs[input.phase] = input;
      return fake.task(input);
    },
  };
  await advanceRun(run, executor, {
    domain: DOMAIN,
    wikiRoot: '/project/.virtual-lab/wiki',
    selectContext: async (options) => {
      requested.push(options);
      return [{ id: 'pytest-discovery', revision: 7, title: 'Historical pytest gate',
        summary: 'The default gate failed', conditions: 'From the project root',
        path: 'pages/pytest-discovery.md', sources: ['.virtual-lab/prior.json#gate'] }];
    },
  });
  assert.equal(run.status, 'passed');
  for (const phase of ['plan', 'review']) {
    const input = inputs[phase];
    const content = input.prompt ?? input.system + input.user;
    assert.match(content, /pytest-discovery/);
    assert.match(content, /"revision":\s*7/);
    assert.match(content, /\.virtual-lab\/prior\.json#gate/);
    const usage = snapshot(run, { events: false }).knowledgeUsage.find((event) => event.phase === phase);
    assert.deepEqual(usage.items, [{ id: 'pytest-discovery', revision: 7, title: 'Historical pytest gate',
      summary: 'The default gate failed', conditions: 'From the project root',
      path: 'pages/pytest-discovery.md', sources: ['.virtual-lab/prior.json#gate'] }]);
  }
  assert(requested.some(({ role, query, wikiRoot }) =>
    role === 'planner' && query.includes('pytest collection') && wikiRoot === '/project/.virtual-lab/wiki'));
  for (const role of ['principal', 'coder', 'critic', 'reviewer']) {
    assert(requested.some((request) => request.role === role), role);
  }
});

test('knowledge retrieval errors are recorded without interrupting research', async () => {
  const run = createRun({ brief: { goal: 'pytest collection' },
    config: { requireDirectionGate: false, requirePlanGate: false } });
  await advanceRun(run, makeExecutor(), {
    ...deps(),
    wikiRoot: '/project/.virtual-lab/wiki',
    selectContext: async () => { throw new Error('cannot read knowledge directory'); },
  });
  assert.equal(run.status, 'passed');
  assert(snapshot(run).events.some((event) =>
    event.kind === 'knowledge' && event.extra?.phase === 'plan' && event.text.includes('cannot read knowledge directory')));
});


/* ------------------------------------------------------------------ */
/* tests                                                               */
/* ------------------------------------------------------------------ */

test('extractJson handles fences, prose and nested braces', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('here you go: {"a":{"b":[1,2]}} thanks'), { a: { b: [1, 2] } });
  assert.deepEqual(extractJson('[{"x":1}]'), [{ x: 1 }]);
  assert.equal(extractJson('no json here'), undefined);
});

test('resolveRubric normalises weights to 1.0', () => {
  const total = RUBRIC.reduce((s, i) => s + i.weight, 0);
  assert.ok(Math.abs(total - 1) < 1e-9, `weights sum to ${total}`);
});

test('run parks at the direction gate and resumes after approval', async () => {
  const exec = makeExecutor({ scoresPerIteration: [{ correctness: 9, rigor: 9, reproducibility: 9, significance: 9, novelty: 9 }] });
  const run = createRun({ brief: { goal: '提升夜间检测召回率', domainId: 'deep-learning' } });

  await advanceRun(run, exec, deps());
  assert.equal(run.status, 'awaiting-gate');
  assert.equal(run.gate.id, 'direction');
  assert.ok(run.direction.title.includes('自监督'));
  assert.equal(run.phase, 'gate-direction');

  // A second advance must not move past a pending gate.
  await advanceRun(run, exec, deps());
  assert.equal(run.status, 'awaiting-gate');

  approveGate(run, '同意');
  await advanceRun(run, exec, deps());
  assert.equal(run.status, 'awaiting-gate');
  assert.equal(run.gate.id, 'plan');
  assert.ok(run.plan.approaches.length >= 1);
  assert.equal(run.roster.length, 9, 'core 5 + 3 domain scientists + 1 extra');
});

test('a passing first iteration finishes the run through the report', async () => {
  const exec = makeExecutor({ scoresPerIteration: [{ correctness: 9, rigor: 9, reproducibility: 9, significance: 9, novelty: 9 }] });
  const run = createRun({ brief: { goal: 'x', domainId: 'deep-learning' } });
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());

  assert.equal(run.status, 'passed');
  assert.equal(run.iterations.length, 1);
  assert.equal(run.iterations[0].gate.passed, true);
  assert.ok(run.report.summary.length > 0);
  assert.equal(run.report.iterationsPassed, 1);
  assert.equal(run.phase, 'done');
});

test('a failing iteration loops back with the previous defects, then passes', async () => {
  const exec = makeExecutor({
    scoresPerIteration: [
      { correctness: 4, rigor: 6, reproducibility: 5, significance: 5, novelty: 5 },
      { correctness: 9, rigor: 9, reproducibility: 9, significance: 9, novelty: 9 },
    ],
  });
  const run = createRun({ brief: { goal: 'x', maxIterations: 4 } });
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());

  assert.equal(run.iterations.length, 2, 'should have looped once');
  assert.equal(run.iterations[0].gate.passed, false);
  assert.equal(run.iterations[1].gate.passed, true);
  assert.equal(run.status, 'passed');

  // The second implementation call must have been told the earlier defects.
  const implementCalls = exec.calls.filter((c) => c.kind === 'task' && c.phase === 'implement');
  assert.equal(implementCalls.length, 2);
});

test('exhausting the iteration budget reports failure without throwing', async () => {
  const weak = { correctness: 3, rigor: 4, reproducibility: 4, significance: 3, novelty: 4 };
  const exec = makeExecutor({ scoresPerIteration: [weak, weak, weak, weak, weak] });
  const run = createRun({ brief: { goal: 'x', maxIterations: 2 } });
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());

  assert.equal(run.iterations.length, 2);
  assert.equal(run.status, 'failed');
  assert.equal(run.report.iterationsPassed, 0);
  assert.ok(run.report.summary.length > 0);
});

test('a failing exec gate blocks the loop even with perfect rubric scores', async () => {
  const exec = makeExecutor({
    scoresPerIteration: [{ correctness: 10, rigor: 10, reproducibility: 10, significance: 10, novelty: 10 }],
    execExit: [1],
  });
  const run = createRun({ brief: { goal: 'x', maxIterations: 1 } });
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());

  assert.equal(run.iterations.length, 1);
  assert.equal(run.iterations[0].gate.passed, false);
  const execGate = run.iterations[0].gate.gates.find((g) => g.id === 'exec');
  assert.equal(execGate.passed, false);
  assert.equal(run.status, 'failed');
});

test('evaluateGates reports every gate, not just the first failure', () => {
  const iteration = {
    review: { weightedScore: 40, scores: { correctness: 3, rigor: 9, reproducibility: 9, significance: 9, novelty: 9 }, defects: [{ severity: 'blocker', issue: 'leak' }] },
    execGates: [{ id: 'e1', passed: false }],
  };
  const decision = evaluateGates(iteration, RUBRIC, {});
  assert.equal(decision.passed, false);
  assert.equal(decision.gates.length, 4);
  assert.deepEqual(
    decision.gates.map((g) => g.passed),
    [false, false, false, false],
  );
  assert.ok(decision.reasons.length >= 3);
});

test('rejecting the direction gate discards it and re-derives with the correction', async () => {
  const exec = makeExecutor({});
  const run = createRun({ brief: { goal: 'x' } });
  await advanceRun(run, exec, deps());
  assert.equal(run.gate.id, 'direction');

  const before = run.direction.title;
  const res = rejectGate(run, '换个更聚焦的方向');
  assert.equal(res.ok, true);
  assert.equal(run.direction, null);
  assert.equal(run.phase, 'direction');
  assert.ok(run.brief.notes.includes('换个更聚焦的方向'));

  await advanceRun(run, exec, deps());
  assert.equal(run.status, 'awaiting-gate');
  assert.equal(run.direction.title, before);
});

test('stopRun terminates and prevents further stepping', async () => {
  const exec = makeExecutor({});
  const run = createRun({ brief: { goal: 'x' } });
  await advanceRun(run, exec, deps());
  stopRun(run, '测试终止');
  assert.equal(run.status, 'stopped');
  const before = run.events.length;
  await advanceRun(run, exec, deps());
  assert.equal(run.events.length, before);
});

test('snapshot is JSON-serialisable and omits nothing the UI needs', async () => {
  const exec = makeExecutor({
    scoresPerIteration: [{ correctness: 9, rigor: 9, reproducibility: 9, significance: 9, novelty: 9 }],
  });
  const run = createRun({ brief: { goal: 'x' } });
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());
  approveGate(run);
  await advanceRun(run, exec, deps());

  const snap = snapshot(run);
  const round = JSON.parse(JSON.stringify(snap));
  assert.equal(round.status, 'passed');
  assert.ok(Array.isArray(round.iterations));
  assert.ok(round.iterations[0].review.weightedScore > 0);
  assert.ok(round.events.length > 0);
  assert.equal(snap.iterations[0].implement.files.length, 2);
});

test('a missing goal fails the run with a clear error instead of hanging', async () => {
  const exec = makeExecutor({});
  const run = createRun({ brief: { goal: '' } });
  await advanceRun(run, exec, deps());
  assert.equal(run.status, 'error');
  assert.ok(String(run.error).includes('研究目标'));
});

test('direction tolerates a model that answers with Chinese JSON keys', async () => {
  const exec = makeExecutor({
    scoresPerIteration: [{ correctness: 9, rigor: 9, reproducibility: 9, significance: 9, novelty: 9 }],
  });
  // Models routinely translate key names despite being told not to.
  const chineseReply = JSON.stringify({
    研究方向: {
      标题: '资源受限条件下自监督初始化对夜间小目标召回的影响',
      一句话定位: '在等预算、等架构的配对实验中判定因果效应',
    },
    核心科学问题: {
      主问题: '自监督对比预训练初始化能否提升夜间小目标召回率？',
      子问题: ['效应是否超出种子间方差？', '是否以日间性能为代价？'],
    },
    研究假设: [
      { 编号: 'H1', 陈述: '对比自监督初始化在夜间小目标上召回更高。', 否证条件: '配对 bootstrap 95% CI 含 0。' },
      { 编号: 'H2', 陈述: '该增益大于监督初始化。', 否证条件: '三种初始化两两差异均不显著。' },
    ],
    成功判据: {
      说明: '以可量化判据为准',
      主判据: [{ 指标: 'NightSmall-Recall@IoU0.5', 判据: '绝对提升 ≥ +3.0 点且 CI 下界 > 0' }],
    },
    为什么值得做: '夜间小目标检测是安防与自动驾驶的高频失效场景。',
    需要哪些领域专家参与: [{ 角色: '自监督对比学习专家', 职责: '判定初始化方案的可比性' }],
  });

  const custom = {
    now: () => Date.now(),
    async turn({ phase }) {
      if (phase === 'direction') return chineseReply;
      return exec.turn({ agent: { tier: 'principal' }, phase });
    },
    task: exec.task,
    exec: exec.exec,
  };

  const run = createRun({ brief: { goal: '提升夜间小目标检测召回率' } });
  await advanceRun(run, custom, deps());

  assert.equal(run.status, 'awaiting-gate');
  assert.equal(run.gate.id, 'direction');
  assert.match(run.direction.title, /资源受限|自监督/, 'title should be read from 研究方向.标题');
  assert.match(run.direction.question, /召回率/, 'question should be read from 核心科学问题.主问题');
  assert.equal(run.direction.hypothesis.length, 2, 'both hypotheses should survive');
  assert.ok(run.direction.successCriteria.length >= 1, 'success criteria should survive');
  assert.match(run.direction.significance, /失效场景/);
  assert.equal(run.direction.extraAgents.length, 1, 'extra domain agents should survive');
});

test('severity words in Chinese still count as blocking defects', () => {
  // A Chinese answer must not slip past the defect gate.
  assert.equal(normSeverity('阻断'), 'blocker');
  assert.equal(normSeverity('Critical'), 'blocker');
  assert.equal(normSeverity('严重'), 'major');
  assert.equal(normSeverity('轻微'), 'minor');

  const iteration = {
    review: {
      weightedScore: 95,
      scores: { correctness: 10, rigor: 10, reproducibility: 10, significance: 10, novelty: 10 },
      defects: [{ severity: normSeverity('阻断'), issue: 'x' }],
    },
    execGates: [],
  };
  const decision = evaluateGates(iteration, RUBRIC, {});
  assert.equal(decision.passed, false);
  assert.equal(decision.gates.find((g) => g.id === 'defects').passed, false);
});

test('approving a gate clears it so the run never looks parked while working', async () => {
  const exec = makeExecutor({});
  const run = createRun({ brief: { goal: 'x' } });
  await advanceRun(run, exec, deps());
  assert.equal(run.status, 'awaiting-gate');
  assert.ok(run.gate);

  approveGate(run, 'ok');
  assert.equal(run.status, 'running');
  assert.equal(run.gate, null, 'a resolved gate must not linger');
  assert.equal(snapshot(run).gate, null);
});

test('repairJson salvages a reply cut off by the token cap', () => {
  // Cut inside the last string of a nested array — the common failure shape.
  const cut = '{\n  "title": "学习率预热",\n  "hypothesis": [\n    "H1 稳定性收益",\n    "H2 非劣性",\n    "H3 剂量非单';
  const repaired = repairJson(cut);
  assert.ok(repaired, 'should salvage something');
  assert.equal(repaired.title, '学习率预热');
  assert.ok(Array.isArray(repaired.hypothesis));
  assert.equal(repaired.hypothesis.length, 2, 'complete hypotheses survive, the partial one is dropped');

  // Cut just after a comma: the dangling separator must not break the parse.
  const trailingComma = '{"a": 1, "b": 2,';
  assert.deepEqual(repairJson(trailingComma), { a: 1, b: 2 });

  // Cut inside a top-level array.
  assert.deepEqual(repairJson('["x", "y", "z'), ['x', 'y']);

  // A balanced document is not "repaired" — it either parses or it does not.
  assert.equal(repairJson('{"ok": true}'), undefined);
});

test('an unparsable reply is reported instead of silently degrading', async () => {
  // A reply with no JSON at all: nothing to repair, so it must be surfaced.
  const prose = '抱歉，我需要更多信息才能制定计划。请补充数据集和研究范围。';
  const run = createRun({ brief: { goal: 'x' } });
  const exec = {
    now: () => Date.now(),
    async turn({ phase }) {
      if (phase === 'plan') return prose;
      return '{}';
    },
    async task() {
      return '{}';
    },
    async exec() {
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  };

  await advanceRun(run, exec, deps());
  // Pass gate 1 so the plan step actually runs.
  assert.equal(run.status, 'awaiting-gate');
  approveGate(run);
  await advanceRun(run, exec, deps());

  const errors = run.events.filter((e) => e.kind === 'error');
  assert.ok(errors.length >= 1, 'a parse failure must appear in the event stream');
  assert.match(errors[0].text, /无法解析/);
  // The run must still be steppable, not wedged.
  assert.ok(['awaiting-gate', 'running'].includes(run.status));
});

test('an executor that throws marks the run as error, not a crash', async () => {
  const run = createRun({ brief: { goal: 'x' } });
  await advanceRun(
    run,
    {
      now: Date.now,
      async turn() {
        throw new Error('LLM 挂了');
      },
      async task() {
        throw new Error('LLM 挂了');
      },
    },
    deps(),
  );
  assert.equal(run.status, 'error');
  assert.ok(String(run.error).includes('LLM 挂了'));
});
