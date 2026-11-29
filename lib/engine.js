/**
 * Virtual Lab engine — the research-institute state machine.
 *
 * This module is deliberately FREE OF DSH IMPORTS. It is a pure, serialisable
 * state machine plus a step function. All side effects (LLM calls, subagent
 * runs, command execution, clock) arrive through an injected `executor`, so the
 * same engine can be unit-tested with fakes and driven by the Host plugin.
 *
 * Lifecycle (mirrors the Nature "Virtual Lab" paper, retargeted at CS):
 *
 *   intake      -> normalise the human's research goal into a brief
 *   direction   -> A (Principal Investigator) fixes direction + success criteria
 *   == GATE 1 (human confirms direction) ==
 *   roster      -> A auto-assembles the scientist agents for this domain
 *   plan        -> B (Research Planner) emits phased plan + approaches
 *   == GATE 2 (human confirms plan) ==
 *   implement   -> C (Coder) writes code                       ┐
 *   critique    -> Critic adversarially reviews the plan/code  │
 *   verify      -> run the domain's real exec gates            ├ iteration n
 *   review      -> D (Reviewer) scores against the rubric      │
 *   gate        -> multi-gate decision: pass, or loop back     ┘
 *   report      -> A synthesises the research report
 *
 * The C<->D loop is the paper's "repeated rounds of optimisation": each failed
 * gate feeds concrete defects back into the next implementation round.
 */

import { buildAgentSystem, buildWorkerBrief } from './prompts.js';
import { selectContext } from './knowledge.js';

export const PHASES = [
  'intake',
  'direction',
  'gate-direction',
  'roster',
  'plan',
  'gate-plan',
  'implement',
  'critique',
  'verify',
  'review',
  'gate-loop',
  'report',
  'done',
];

export const TERMINAL = new Set(['passed', 'failed', 'stopped', 'error']);

const EVENT_CAP = 500;
const TRANSCRIPT_CAP = 6000;

export const DEFAULT_CONFIG = {
  /** Iterations of the C<->D loop before the run gives up. */
  maxIterations: 4,
  /** Weighted rubric score (0-100) needed to clear the review gate. */
  rubricThreshold: 75,
  /** Every rubric item whose weight >= criticalWeight must reach this 0-10 score. */
  minItemScore: 6,
  criticalWeight: 0.2,
  /** Whether failing exec gates block the loop. */
  execGatesRequired: true,
  /** Whether every declared exec gate must pass, or just one. */
  execGatesAllMustPass: true,
  /** Stop the run instead of looping when the loop budget is exhausted. */
  failOnExhausted: false,
  /** Human approval required at the two planning gates. */
  requireDirectionGate: true,
  requirePlanGate: true,
};

/* ------------------------------------------------------------------ */
/* ids                                                                 */
/* ------------------------------------------------------------------ */

let counter = 0;

function nextId(prefix) {
  counter = (counter + 1) % 1e6;
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 7);
  return `${prefix}-${t}${r}${counter.toString(36)}`;
}

export function newRunId() {
  return nextId('vl');
}

/* ------------------------------------------------------------------ */
/* state construction                                                  */
/* ------------------------------------------------------------------ */

export function createRun(options = {}) {
  const now = options.now ?? Date.now();
  const config = { ...DEFAULT_CONFIG, ...(options.config ?? {}) };
  const brief = options.brief ?? {};
  const run = {
    id: options.id ?? newRunId(),
    version: 1,
    createdAt: now,
    updatedAt: now,
    status: 'running',
    config,
    brief: {
      goal: String(brief.goal ?? '').trim(),
      domainId: brief.domainId ?? 'general-cs',
      constraints: String(brief.constraints ?? '').trim(),
      notes: String(brief.notes ?? '').trim(),
      maxIterations: Number.isFinite(brief.maxIterations) ? brief.maxIterations : config.maxIterations,
    },
    phase: 'intake',
    iteration: 0,
    gate: null,
    direction: null,
    roster: [],
    plan: null,
    iterations: [],
    events: [],
    knowledgeUsage: [],
    error: null,
    report: null,
    cwd: options.cwd ?? null,
    counts: { turns: 0, tasks: 0, execs: 0, agents: 0 },
  };
  log(run, 'system', 'phase', `研究所启动：${run.brief.goal || '(未提供研究目标)'}`);
  return run;
}

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

export function log(run, actor, kind, text, extra) {
  const entry = {
    seq: run.events.length ? run.events[run.events.length - 1].seq + 1 : 1,
    t: Date.now(),
    actor,
    kind,
    text: String(text ?? ''),
    ...(extra ? { extra } : {}),
  };
  run.events.push(entry);
  if (run.events.length > EVENT_CAP) run.events.splice(0, run.events.length - EVENT_CAP);
  return entry;
}

function clip(s, n = TRANSCRIPT_CAP) {
  const str = typeof s === 'string' ? s : JSON.stringify(s ?? '', null, 2);
  if (str.length <= n) return str;
  return str.slice(0, n) + `\n… [truncated ${str.length - n} chars]`;
}

/**
 * Pull the first JSON object/array out of a model reply. Models wrap JSON in
 * prose and fences often enough that a bare JSON.parse is not good enough.
 */
export function extractJson(text) {
  if (typeof text !== 'string') return undefined;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [];
  if (fenced) candidates.push(fenced[1]);
  candidates.push(text);
  for (const raw of candidates) {
    const trimmed = raw.trim();
    try {
      return JSON.parse(trimmed);
    } catch {
      /* fall through to brace scanning */
    }
    const start = trimmed.search(/[[{]/);
    if (start === -1) continue;
    const open = trimmed[start];
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth += 1;
      else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(trimmed.slice(start, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  return undefined;
}

function asArray(v) {
  if (Array.isArray(v)) return v;
  if (v == null) return [];
  return [v];
}

function asString(v, fallback = '') {
  if (typeof v === 'string') return v.trim();
  if (v == null) return fallback;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return fallback;
  }
}

function clampScore(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(10, n));
}

/** Models answer "阻断"/"严重"/"轻微" as readily as blocker/major/minor. */
function normSeverity(v) {
  const s = String(v ?? '').toLowerCase();
  if (/block|阻断|阻塞|致命|critical|fatal/.test(s)) return 'blocker';
  if (/minor|轻微|次要|小|trivial|nit/.test(s)) return 'minor';
  return 'major';
}

function normKey(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
}

/**
 * Field lookup that tolerates the model translating keys.
 *
 * Asking for English keys does not guarantee English keys: models routinely
 * answer a Chinese prompt with Chinese key names (`研究方向` instead of
 * `title`). Dropping that reply would silently collapse the whole direction
 * step, so every structured reply is read through these helpers.
 */
function pickField(obj, names) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  for (const n of names) {
    if (Object.prototype.hasOwnProperty.call(obj, n)) return obj[n];
  }
  const keys = Object.keys(obj);
  for (const n of names) {
    const target = normKey(n);
    if (!target) continue;
    const hit = keys.find((k) => normKey(k) === target);
    if (hit !== undefined) return obj[hit];
  }
  return undefined;
}

/** Look one or two levels down through single-key wrappers. */
function pickDeep(obj, names, depth = 0) {
  const hit = pickField(obj, names);
  if (hit !== undefined) return hit;
  if (depth >= 2 || !obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const inner = pickDeep(value, names, depth + 1);
      if (inner !== undefined) return inner;
    }
  }
  return undefined;
}

/** Flatten any nested structure into readable strings, preserving every leaf. */
function flattenStrings(value, depth = 0) {
  if (value == null) return [];
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)];
  if (depth > 4) return [];
  if (Array.isArray(value)) return value.flatMap((v) => flattenStrings(v, depth + 1));
  if (typeof value === 'object') {
    const out = [];
    for (const [k, v] of Object.entries(value)) {
      const flat = flattenStrings(v, depth + 1);
      if (!flat.length) continue;
      out.push(flat.length === 1 && flat[0].startsWith(`${k}`) ? flat[0] : `${k}：${flat.join('；')}`);
    }
    return out;
  }
  return [];
}

/**
 * Salvage a truncated JSON object.
 *
 * Research agents write long structured answers, and a reply cut off by the
 * token cap is common. Losing the whole answer is far worse than keeping the
 * fields that did arrive, so this closes the open containers at the last safe
 * element boundary and parses what survives.
 */
function repairJson(text) {
  if (typeof text !== 'string') return undefined;
  const start = text.search(/[[{]/);
  if (start === -1) return undefined;
  let src = text.slice(start).trimEnd();

  // Only truncated input is worth repairing; a balanced document that failed to
  // parse is broken for a different reason and guessing would hide it.
  if (isBalancedJson(src)) return undefined;

  // Prefer cutting at an element boundary so a half-written string is dropped
  // rather than salvaged into a misleading fragment.
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const cut = lastElementBoundary(src);
    const base = cut > 1 ? src.slice(0, cut).replace(/[\s,]+$/, '') : src;
    const closed = closeTruncatedJson(base);
    if (closed) {
      try {
        return JSON.parse(closed);
      } catch {
        /* keep shortening */
      }
    }
    if (cut <= 1) break;
    src = src.slice(0, cut).replace(/[\s,]+$/, '');
  }

  // Last resort: a single truncated value with no boundary, close mid-string.
  const fallback = closeTruncatedJson(src);
  if (fallback) {
    try {
      return JSON.parse(fallback);
    } catch {
      /* give up */
    }
  }
  return undefined;
}

/** True when every container is closed and no string is left open. */
function isBalancedJson(src) {
  const stack = [];
  let inStr = false;
  let esc = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      if (!stack.length) return false;
      stack.pop();
    }
  }
  return !inStr && stack.length === 0;
}

/** Index of the last `,` that sits outside a string, or -1. */
function lastElementBoundary(src) {
  let inStr = false;
  let esc = false;
  let last = -1;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === ',') last = i;
  }
  return last;
}

/** Close a possibly-mid-string, possibly-open JSON fragment. */
function closeTruncatedJson(src) {
  const stack = [];
  let inStr = false;
  let esc = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      if (!stack.length) return undefined;
      stack.pop();
    }
  }
  if (!stack.length && !inStr) return undefined; // already balanced; parse failed for another reason

  let out = src.replace(/[\s,]+$/, '');
  if (inStr) out += '"';
  while (stack.length) {
    const open = stack.pop();
    out += open === '{' ? '}' : ']';
  }
  return out;
}

/**
 * Read a structured reply, reporting loudly when it cannot be parsed.
 *
 * Truncation by the token cap is the usual cause. A salvaged parse keeps the
 * run useful; an outright failure is surfaced in the event stream and the UI
 * instead of quietly collapsing to default values.
 */
function structured(run, reply) {
  const parsed = extractJson(reply);
  if (parsed) return parsed;

  const repaired = repairJson(reply);
  if (repaired && typeof repaired === 'object' && Object.keys(repaired).length) {
    log(run, 'system', 'gate', `${run.phase} 的结构化输出被截断，已抢救出可用字段（后续轮次可补全）`);
    return repaired;
  }

  log(run, 'system', 'error', `${run.phase} 的结构化输出无法解析，本步已退化为默认值`);
  return {};
}

/** Coerce any reply value into one human-readable string. */
function toText(value, prefer = ['标题', 'title', '陈述', '描述', 'description', 'name', '值']) {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((v) => toText(v, prefer)).filter(Boolean).join('；');
  if (typeof value === 'object') {
    const hit = pickField(value, prefer);
    if (hit !== undefined) return toText(hit, prefer);
    return flattenStrings(value).join('；');
  }
  return String(value);
}

/** Coerce any reply value into a clean string list. */
function toList(value) {
  if (value == null) return [];
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const flat = flattenStrings(item);
        if (flat.length) out.push(flat.join('；'));
      } else {
        const text = toText(item);
        if (text) out.push(text);
      }
    }
    return out.filter(Boolean);
  }
  if (typeof value === 'object') {
    const flat = flattenStrings(value);
    return flat.length ? flat : [toText(value)].filter(Boolean);
  }
  const text = toText(value);
  return text ? [text] : [];
}

/* ------------------------------------------------------------------ */
/* roster                                                              */
/* ------------------------------------------------------------------ */

const CORE_ROLES = [
  {
    id: 'principal',
    tier: 'principal',
    title: { zh: '主导师（A）', en: 'Principal investigator (A)' },
    expertise: {
      zh: '跨领域科研选题、方法论判断与资源权衡，熟悉人工智能与计算机科学各子方向。',
      en: 'Cross-disciplinary research judgement, methodology and resource trade-offs across AI and computer science.',
    },
    goal: { zh: '让这项研究产生真实、可复现、有意义的科学贡献。', en: 'Make the research a real, reproducible and meaningful contribution.' },
    role: { zh: '确定研究方向、目标与成功判据，主导团队组建、方案抉择与最终结论。', en: 'Fix the direction, goals and success criteria; lead team formation, approach selection and final conclusions.' },
  },
  {
    id: 'planner',
    tier: 'planner',
    title: { zh: '研究计划官（B）', en: 'Research planner (B)' },
    expertise: { zh: '科研项目管理、实验设计、里程碑拆解与验收标准定义。', en: 'Research project management, experiment design, milestone decomposition and acceptance criteria.' },
    goal: { zh: '把方向转化为一份可执行、可验收、风险显式的研究计划。', en: 'Turn the direction into an executable, checkable plan with explicit risks.' },
    role: { zh: '产出阶段化研究计划、候选技术路线、指标与验收标准。', en: 'Produce the phased plan, candidate approaches, metrics and acceptance criteria.' },
  },
  {
    id: 'coder',
    tier: 'coder',
    title: { zh: '代码工程师（C）', en: 'Coder (C)' },
    expertise: { zh: '科研级代码实现：数据管线、模型训练、实验脚本、评测与可复现封装。', en: 'Research-grade implementation: data pipelines, training, experiment scripts, evaluation and reproducible packaging.' },
    goal: { zh: '把方案落成能真正跑起来、可复现、可验收的代码与实验结果。', en: 'Turn the approach into code and experiments that actually run, reproduce and pass acceptance.' },
    role: { zh: '在本轮实现中编写/修改真实代码，运行实验，并报告实际结果。', en: 'Write and modify real code for this round, run experiments, and report actual results.' },
  },
  {
    id: 'reviewer',
    tier: 'reviewer',
    title: { zh: '代码审查官（D）', en: 'Code reviewer (D)' },
    expertise: { zh: '代码与实验的严格审查：正确性、可复现性、统计有效性、隐患识别。', en: 'Rigorous review of code and experiments: correctness, reproducibility, statistical validity, hazard detection.' },
    goal: { zh: '以对抗性标准挑出所有会导致结论不可信的问题。', en: 'Find every issue that would make the conclusion untrustworthy.' },
    role: { zh: '按结构化 rubric 打分、列出具体缺陷与修复建议，并给出通过/驳回判定。', en: 'Score against the rubric, list concrete defects and fixes, and give a pass/reject verdict.' },
  },
  {
    id: 'critic',
    tier: 'critic',
    title: { zh: '科学批评者', en: 'Scientific critic' },
    expertise: { zh: '专长于发现推理跳跃、未验证假设、选择性报告与过度声称。', en: 'Finding reasoning gaps, unverified assumptions, selective reporting and overclaiming.' },
    goal: { zh: '在问题进入审查之前就把它逼出来。', en: 'Force problems out before they reach review.' },
    role: { zh: '对本轮方案与实现做快速对抗性批评，指出最可能失败的三个点。', en: 'Fast adversarial critique of the approach and implementation, naming the three most likely failure points.' },
  },
];

function coreRole(tier) {
  return CORE_ROLES.find((r) => r.tier === tier);
}

function scientistFromDomain(role, domainId) {
  return {
    id: `sci-${role.id}`,
    tier: 'scientist',
    domainId,
    title: role.title,
    expertise: role.expertise,
    goal: role.goal,
    role: role.role,
  };
}

/**
 * Build the roster. A's requested extra agents are honoured, but the five core
 * seats are always present because the loop is defined in terms of them.
 */
function buildRoster(direction, domain) {
  const roster = CORE_ROLES.map((r) => ({ ...r }));
  const scientists = (domain?.roles ?? []).map((r) => scientistFromDomain(r, domain.id));
  roster.push(...scientists);
  // Any extra scientist seats A invented that the domain library does not cover.
  for (const extra of asArray(direction?.extraAgents)) {
    const title = typeof extra?.title === 'object' ? extra.title : { zh: asString(extra?.title), en: asString(extra?.title) };
    const name = normKey(title.en || title.zh);
    if (!name) continue;
    if (roster.some((r) => normKey(r.title.en || r.title.zh) === name)) continue;
    roster.push({
      id: `extra-${name.slice(0, 24)}`,
      tier: 'scientist',
      domainId: domain?.id,
      title,
      expertise: typeof extra.expertise === 'object' ? extra.expertise : { zh: asString(extra.expertise), en: asString(extra.expertise) },
      goal: typeof extra.goal === 'object' ? extra.goal : { zh: asString(extra.goal), en: asString(extra.goal) },
      role: typeof extra.role === 'object' ? extra.role : { zh: asString(extra.role), en: asString(extra.role) },
    });
  }
  return roster;
}

export function agentByTier(run, tier) {
  return run.roster.find((r) => r.tier === tier);
}

/* ------------------------------------------------------------------ */
/* gate evaluation — the "多重闸门"                                    */
/* ------------------------------------------------------------------ */

export function evaluateGates(iteration, rubric, config) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const reasons = [];
  const gates = [];

  /* Gate 1: weighted rubric score */
  const weighted = iteration.review?.weightedScore ?? 0;
  const rubricPass = weighted >= cfg.rubricThreshold;
  gates.push({
    id: 'rubric',
    label: { zh: 'Rubric 加权评分', en: 'Weighted rubric score' },
    passed: rubricPass,
    detail: `${weighted.toFixed(1)} / 100 ${rubricPass ? '≥' : '<'} ${cfg.rubricThreshold}`,
    kind: 'score',
    value: weighted,
    threshold: cfg.rubricThreshold,
  });
  if (!rubricPass) reasons.push(`加权评分 ${weighted.toFixed(1)} 低于阈值 ${cfg.rubricThreshold}`);

  /* Gate 2: no weak critical dimension */
  const scores = iteration.review?.scores ?? {};
  const weak = [];
  for (const item of rubric ?? []) {
    if ((item.weight ?? 0) < cfg.criticalWeight) continue;
    const score = clampScore(scores[item.id] ?? scores[normKey(item.id)] ?? 0);
    if (score < cfg.minItemScore) weak.push(`${item.id}=${score}`);
  }
  const criticalPass = weak.length === 0;
  gates.push({
    id: 'critical',
    label: { zh: '关键维度下限', en: 'Critical dimension floor' },
    passed: criticalPass,
    detail: criticalPass ? `全部权重 ≥${cfg.criticalWeight} 的维度 ≥ ${cfg.minItemScore}` : `未达标：${weak.join(', ')}`,
    kind: 'checks',
  });
  if (!criticalPass) reasons.push(`关键维度低于下限：${weak.join(', ')}`);

  /* Gate 3: real execution */
  const execs = iteration.execGates ?? [];
  const execRequired = cfg.execGatesRequired && execs.length > 0;
  const execPassed = !execRequired
    ? true
    : cfg.execGatesAllMustPass
      ? execs.every((e) => e.passed)
      : execs.some((e) => e.passed);
  gates.push({
    id: 'exec',
    label: { zh: '真实执行结果', en: 'Real execution result' },
    passed: execPassed,
    detail: !execRequired
      ? '无必需执行闸门'
      : `${execs.filter((e) => e.passed).length}/${execs.length} 通过（${execs.map((e) => `${e.id}:${e.passed ? 'PASS' : 'FAIL'}`).join(', ')}）`,
    kind: 'exec',
  });
  if (!execPassed && execRequired) reasons.push('执行闸门未通过');

  /* Gate 4: no blocker defects */
  const defects = iteration.review?.defects ?? [];
  const blockers = defects.filter((d) => String(d.severity ?? '').toLowerCase().startsWith('block'));
  const defectPass = blockers.length === 0;
  gates.push({
    id: 'defects',
    label: { zh: '阻断性缺陷', en: 'Blocking defects' },
    passed: defectPass,
    detail: defectPass ? '无阻断级缺陷' : `${blockers.length} 个阻断级缺陷`,
    kind: 'count',
    value: blockers.length,
  });
  if (!defectPass) reasons.push(`存在 ${blockers.length} 个阻断级缺陷`);

  const passed = gates.every((g) => g.passed);
  return { passed, gates, reasons };
}

/* ------------------------------------------------------------------ */
/* rubric resolution                                                   */
/* ------------------------------------------------------------------ */

export function resolveRubric(run, domain) {
  const rubric = domain?.rubric?.length
    ? domain.rubric
    : [
        { id: 'correctness', weight: 0.25, label: { zh: '方法正确性', en: 'Methodological correctness' } },
        { id: 'rigor', weight: 0.2, label: { zh: '实验充分性', en: 'Experimental sufficiency' } },
        { id: 'reproducibility', weight: 0.2, label: { zh: '代码质量与可复现性', en: 'Code quality and reproducibility' } },
        { id: 'significance', weight: 0.2, label: { zh: '结果显著性', en: 'Result significance' } },
        { id: 'novelty', weight: 0.15, label: { zh: '创新性', en: 'Novelty' } },
      ];
  // Normalise weights to exactly 1.0 so a bad domain file cannot skew scores.
  const total = rubric.reduce((s, i) => s + (Number(i.weight) || 0), 0) || 1;
  return rubric.map((i) => ({ ...i, weight: (Number(i.weight) || 0) / total }));
}

/* ------------------------------------------------------------------ */
/* the step function                                                   */
/* ------------------------------------------------------------------ */

/**
 * Advance the run by exactly one unit of work.
 *
 * Returns `{ run, done, awaiting }`:
 *   done     — the run reached a terminal status on this step
 *   awaiting — the run needs a human/agent decision before it can continue
 *
 * The caller (`advanceRun`) loops this until a stop condition. Keeping the
 * granularity at one unit is what lets the UI show real progress.
 */
export async function step(run, executor, deps = {}) {
  const t = executor.now?.() ?? Date.now();
  run.updatedAt = t;

  if (TERMINAL.has(run.status)) return { run, done: true, awaiting: false };
  if (run.status === 'awaiting-gate') return { run, done: false, awaiting: true };

  const domain = deps.domain ?? null;
  const ctx = { run, domain, executor, deps };

  try {
    switch (run.phase) {
      case 'intake':
        return await stepIntake(ctx);
      case 'direction':
        return await stepDirection(ctx);
      case 'gate-direction':
        return stepGateDirection(run);
      case 'roster':
        return stepRoster(ctx, deps);
      case 'plan':
        return await stepPlan(ctx);
      case 'gate-plan':
        return stepGatePlan(run);
      case 'implement':
        return await stepImplement(ctx);
      case 'critique':
        return await stepCritique(ctx);
      case 'verify':
        return await stepVerify(ctx, deps);
      case 'review':
        return await stepReview(ctx);
      case 'gate-loop':
        return stepGateLoop(ctx);
      case 'report':
        return await stepReport(ctx);
      default:
        throw new Error(`unknown phase: ${run.phase}`);
    }
  } catch (error) {
    run.status = 'error';
    run.error = String(error?.message ?? error);
    log(run, 'system', 'error', `步进失败（${run.phase}）：${run.error}`);
    return { run, done: true, awaiting: false };
  }
}

async function knowledgeFor({ run, domain, deps }, role) {
  if (!deps.wikiRoot) return [];
  const query = [
    run.brief.goal,
    run.brief.constraints,
    run.brief.normalized?.question,
    run.direction?.title,
    run.direction?.question,
  ].filter(Boolean).join(' ');
  try {
    const items = await (deps.selectContext ?? selectContext)({
      wikiRoot: deps.wikiRoot,
      domain: domain?.id ?? run.brief.domainId,
      role,
      query,
    });
    if (items.length) {
      const usage = { role, phase: run.phase, iteration: run.iteration, items };
      (run.knowledgeUsage ??= []).push(usage);
      log(run, role, 'knowledge', `提供了 ${items.length} 条知识库证据`, {
        ...usage, items: items.map(({ id, revision }) => ({ id, revision })),
      });
    }
    return items;
  } catch (error) {
    log(run, role, 'knowledge', `知识库检索失败：${String(error?.message ?? error)}`, { phase: run.phase });
    return [];
  }
}

function currentIteration(run) {
  const n = run.iterations.length;
  return n ? run.iterations[n - 1] : null;
}

function describe(role) {
  if (!role) return 'unknown';
  return role.title?.zh || role.title?.en || role.id;
}

/* -- intake --------------------------------------------------------- */

async function stepIntake({ run, domain, executor }) {
  if (!run.brief.goal) {
    throw new Error('缺少研究目标：请在 start 时提供 goal');
  }
  const reply = await executor.turn({
    agent: coreRole('principal'),
    phase: 'intake',
    temperature: 0.2,
    system: deps_intakeSystem(),
    user: [
      `研究目标（人类研究员给出）：${run.brief.goal}`,
      run.brief.constraints ? `约束条件：${run.brief.constraints}` : '',
      run.brief.notes ? `补充说明：${run.brief.notes}` : '',
      domain ? `研究领域：${domain.label?.zh ?? domain.id}（${domain.summary?.zh ?? ''}）` : '',
      '请把这个目标规范化成一条清晰、可研究、可验收的研究问题。输出 JSON。',
    ]
      .filter(Boolean)
      .join('\n'),
  });
  run.counts.turns += 1;
  const parsed = structured(run, reply);
  run.brief.normalized = {
    question: asString(parsed.question) || run.brief.goal,
    scope: asString(parsed.scope),
    successOracle: asString(parsed.successOracle),
    outOfScope: asArray(parsed.outOfScope).map((x) => asString(x)).filter(Boolean),
  };
  log(run, 'principal', 'message', `研究问题规范化：${run.brief.normalized.question}`);
  run.phase = 'direction';
  return { run, done: false, awaiting: false };
}

function deps_intakeSystem() {
  return [
    '你是虚拟 AI 研究所的所长，负责把人类研究员提出的原始目标规范化为可研究的问题。',
    '要求：保留目标原意，补足可验证的成功判据，显式列出不做的事（outOfScope），不要发明人类未授权的约束。',
    '只输出 JSON：{"question": "...", "scope": "...", "successOracle": "...", "outOfScope": ["..."]}',
  ].join('\n');
}

/* -- direction ------------------------------------------------------ */

async function stepDirection(ctx) {
  const { run, domain, executor } = ctx;
  const pi = coreRole('principal');
  const reply = await executor.turn({
    agent: pi,
    phase: 'direction',
    temperature: 0.6,
    system: buildAgentSystem(pi, run, {
      knowledge: await knowledgeFor(ctx, 'principal'),
      agenda: '确定本研究所这项研究的研究方向、目标与成功判据',
      agendaQuestions: [
        '这项研究要回答的核心科学问题是什么？',
        '成功的判据是什么（可量化）？',
        '为什么值得做，关键科学价值在哪？',
        '需要哪些领域专家参与？',
      ],
      rules: ['方向必须可被实验验证', '成功判据必须可量化', '不要指定具体实现细节（那是 B 的职责）'],
    }),
    user: [
      `研究问题：${run.brief.normalized?.question ?? run.brief.goal}`,
      `原始目标：${run.brief.goal}`,
      run.brief.constraints ? `约束：${run.brief.constraints}` : '',
      domain ? `领域：${domain.label?.zh}。该领域基线：${domain.baseline?.zh ?? ''}` : '',
      domain?.risks?.length ? `该领域已知陷阱：${domain.risks.map((r) => r.zh ?? r).join('；')}` : '',
      '请只输出一个 JSON 对象，key 必须逐字使用以下英文名（禁止翻译 key，禁止包裹在其它对象里）：',
      '{"title": "方向标题(一句话)", "question": "核心科学问题", "hypothesis": ["假设1", "假设2"], "successCriteria": ["可量化判据1", "可量化判据2"], "significance": "为什么值得做", "extraAgents": [{"title": "额外领域专家名", "expertise": "专长", "goal": "目标", "role": "职责"}]}',
      '务必完整且紧凑：hypothesis 3–4 条、每条不超过 60 字；successCriteria 3–5 条；significance 不超过 120 字。不要在 JSON 之外写任何解释，也不要展开长段落。',
    ]
      .filter(Boolean)
      .join('\n'),
  });
  run.counts.turns += 1;
  const parsed = structured(run, reply);
  run.direction = {
    title:
      toText(pickDeep(parsed, ['title', 'name', '标题', '研究方向', '研究方向标题', '方向'])) || run.brief.goal,
    question:
      toText(pickDeep(parsed, ['question', 'coreQuestion', 'mainQuestion', '核心问题', '主问题', '核心科学问题', '研究问题'])) ||
      run.brief.normalized?.question ||
      run.brief.goal,
    hypothesis: toList(pickDeep(parsed, ['hypothesis', 'hypotheses', '研究假设', '假设', '科学假设'])),
    successCriteria: toList(
      pickDeep(parsed, ['successCriteria', 'success_criteria', '成功判据', '成功标准', '验收标准', '判据']),
    ),
    significance: toText(pickDeep(parsed, ['significance', 'why', '为什么值得做', '科学价值', '研究意义', '意义'])),
    extraAgents: asArray(pickDeep(parsed, ['extraAgents', 'extra_agents', '领域专家', '需要哪些领域专家参与', '需要的专家'])),
    raw: clip(reply, 4000),
  };
  log(run, 'principal', 'message', `A 定方向：${run.direction.title}`, {
    hypotheses: run.direction.hypothesis,
    successCriteria: run.direction.successCriteria,
  });

  if (run.config.requireDirectionGate) {
    run.phase = 'gate-direction';
    run.status = 'awaiting-gate';
    run.gate = {
      id: 'direction',
      phase: 'direction',
      label: { zh: '闸门 1 · 确认研究方向', en: 'Gate 1 · confirm direction' },
      askedAt: Date.now(),
      payload: run.direction,
    };
    log(run, 'system', 'gate', '等待人类确认研究方向（闸门 1）');
  } else {
    run.phase = 'roster';
  }
  return { run, done: false, awaiting: run.status === 'awaiting-gate' };
}

function stepGateDirection(run) {
  if (run.status === 'awaiting-gate') return { run, done: false, awaiting: true };
  run.phase = 'roster';
  return { run, done: false, awaiting: false };
}

/* -- roster --------------------------------------------------------- */

function stepRoster(ctx, deps) {
  const { run, domain } = ctx;
  run.roster = buildRoster(run.direction, domain);
  run.counts.agents = run.roster.length;
  const scientists = run.roster.filter((r) => r.tier === 'scientist');
  log(
    run,
    'principal',
    'phase',
    `A 组建团队：${run.roster.length} 个 agent（含 ${scientists.length} 位领域科学家：${scientists.map((r) => r.title?.zh).join('、')}）`,
  );
  run.phase = 'plan';
  return { run, done: false, awaiting: false };
}

/* -- plan ----------------------------------------------------------- */

async function stepPlan(ctx) {
  const { run, domain, executor } = ctx;
  const planner = coreRole('planner');
  const scientists = run.roster.filter((r) => r.tier === 'scientist');
  const reply = await executor.turn({
    agent: planner,
    phase: 'plan',
    temperature: 0.5,
    system: buildAgentSystem(planner, run, {
      knowledge: await knowledgeFor(ctx, 'planner'),
      agenda: '为已确认的研究方向制定可执行的研究计划',
      agendaQuestions: [
        '研究分几个阶段，每阶段的产出与退出判据是什么？',
        '有哪些候选技术路线，各自风险是什么？',
        '用哪些指标与基线来衡量成功？',
        '本轮实验的最小可验证单元是什么？',
      ],
      rules: [
        '计划必须可被 D 按 rubric 验收',
        '每条路线必须写明失败模式',
        '指标必须与 A 的成功判据对齐',
      ],
      contexts: [
        domain ? `领域工具链：${(domain.toolchain ?? []).map((x) => x.name).join('、')}` : '',
        domain ? `领域数据集：${(domain.datasets ?? []).map((x) => x.name).join('、')}` : '',
        domain?.metrics?.length ? `领域指标：${domain.metrics.map((m) => `${m.label?.zh ?? m.id}(${m.direction === 'lower' ? '越低越好' : '越高越好'})`).join('、')}` : '',
        scientists.length ? `可供咨询的领域科学家：${scientists.map((s) => describe(s)).join('、')}` : '',
      ].filter(Boolean),
    }),
    user: [
      `研究方向：${run.direction?.title}`,
      `核心问题：${run.direction?.question}`,
      `成功判据：${(run.direction?.successCriteria ?? []).join('；')}`,
      `假设：${(run.direction?.hypothesis ?? []).join('；')}`,
      run.brief.constraints ? `约束：${run.brief.constraints}` : '',
      '请只输出一个 JSON 对象，key 必须逐字使用以下英文名（禁止翻译 key）：',
      '{"stages": [{"id": "s1", "name": "阶段名", "goal": "目标", "deliverables": ["产出"], "exitCriteria": ["退出判据"]}], "approaches": [{"id": "a1", "name": "路线名", "rationale": "理由", "risk": "风险", "minimalUnit": "最小可验证单元"}], "metrics": [{"id": "m1", "label": "指标名", "direction": "higher|lower", "target": "目标值"}], "baseline": "对照基线"}',
      '务必完整且紧凑：stages 3–5 个，每阶段的 deliverables 与 exitCriteria 各不超过 3 条；approaches 2–3 条。不要在 JSON 之外写任何解释。',
    ]
      .filter(Boolean)
      .join('\n'),
  });
  run.counts.turns += 1;
  const parsed = structured(run, reply);
  const rawStages = asArray(pickDeep(parsed, ['stages', '阶段', '研究阶段', 'phases']));
  const rawApproaches = asArray(pickDeep(parsed, ['approaches', '路线', '候选路线', '技术路线', '技术方案']));
  const rawMetrics = asArray(pickDeep(parsed, ['metrics', '指标', '评估指标', '衡量指标']));
  run.plan = {
    stages: rawStages.map((s, i) => ({
      id: toText(pickField(s, ['id'])) || `stage-${i + 1}`,
      name: toText(pickField(s, ['name', '名称', '阶段名'])) || `阶段 ${i + 1}`,
      goal: toText(pickField(s, ['goal', '目标'])),
      deliverables: toList(pickField(s, ['deliverables', '产出', '交付物'])),
      exitCriteria: toList(pickField(s, ['exitCriteria', 'exit_criteria', '退出判据', '完成判据', '验收标准'])),
    })),
    approaches: rawApproaches.map((a, i) => ({
      id: toText(pickField(a, ['id'])) || `approach-${i + 1}`,
      name: toText(pickField(a, ['name', '名称', '路线名'])) || `路线 ${i + 1}`,
      rationale: toText(pickField(a, ['rationale', '理由', '依据'])),
      risk: toText(pickField(a, ['risk', '风险', '失败模式'])),
      minimalUnit: toText(pickField(a, ['minimalUnit', 'minimal_unit', '最小可验证单元', '最小实验'])),
    })),
    metrics: rawMetrics.map((m) => ({
      id: toText(pickField(m, ['id'])) || normKey(toText(pickField(m, ['label', '指标名', '名称']))).slice(0, 24),
      label: toText(pickField(m, ['label', '指标名', '名称'])),
      direction: /lower|越低|下降|降低|min/i.test(toText(pickField(m, ['direction', '方向']))) ? 'lower' : 'higher',
      target: toText(pickField(m, ['target', '目标值', '阈值'])) || null,
    })),
    baseline: toText(pickDeep(parsed, ['baseline', '基线', '对照', '对照基线'])) || (domain?.baseline?.zh ?? ''),
    raw: clip(reply, 4000),
  };
  if (!run.plan.approaches.length) {
    run.plan.approaches = [
      {
        id: 'approach-1',
        name: '按计划直接实现主路线',
        rationale: 'B 未给出结构化路线，退化为单一主路线。',
        risk: '未评估替代方案。',
        minimalUnit: run.plan.stages[0]?.goal ?? '',
      },
    ];
  }
  log(run, 'planner', 'message', `B 交付研究计划：${run.plan.stages.length} 个阶段 / ${run.plan.approaches.length} 条候选路线`, {
    approaches: run.plan.approaches.map((a) => a.name),
    metrics: run.plan.metrics.map((m) => m.label),
  });

  if (run.config.requirePlanGate) {
    run.phase = 'gate-plan';
    run.status = 'awaiting-gate';
    run.gate = {
      id: 'plan',
      phase: 'plan',
      label: { zh: '闸门 2 · 确认研究计划', en: 'Gate 2 · confirm plan' },
      askedAt: Date.now(),
      payload: run.plan,
    };
    log(run, 'system', 'gate', '等待人类确认研究计划（闸门 2）');
  } else {
    startIteration(run);
  }
  return { run, done: false, awaiting: run.status === 'awaiting-gate' };
}

function stepGatePlan(run) {
  if (run.status === 'awaiting-gate') return { run, done: false, awaiting: true };
  startIteration(run);
  return { run, done: false, awaiting: false };
}

/* -- iteration loop -------------------------------------------------- */

function startIteration(run) {
  const n = run.iterations.length + 1;
  const approach = run.plan?.approaches?.[Math.min(n - 1, (run.plan?.approaches?.length ?? 1) - 1)] ?? { id: 'approach-1', name: '主路线' };
  run.iteration = n;
  run.iterations.push({
    n,
    startedAt: Date.now(),
    endedAt: null,
    approach: { id: approach.id, name: approach.name, rationale: approach.rationale, risk: approach.risk },
    implement: null,
    critique: null,
    execGates: [],
    review: null,
    gate: null,
  });
  run.phase = 'implement';
  log(run, 'system', 'phase', `进入 C↔D 循环第 ${n} 轮，路线：${approach.name}`);
}

async function stepImplement(ctx) {
  const { run, domain, executor } = ctx;
  const iter = currentIteration(run);
  const coder = coreRole('coder');
  const defects = iter.n > 1 ? previousDefects(run) : [];
  const stage = run.plan?.stages?.[Math.min(iter.n - 1, (run.plan?.stages?.length ?? 1) - 1)] ?? run.plan?.stages?.[0];
  const prompt = [
    `研究问题：${run.brief.normalized?.question ?? run.brief.goal}`,
    `研究方向：${run.direction?.title}`,
    `成功判据：${(run.direction?.successCriteria ?? []).join('；')}`,
    stage ? `本轮只做计划中的这一阶段：${stage.name} — ${stage.goal}` : '',
    stage?.exitCriteria?.length ? `该阶段的退出判据：${stage.exitCriteria.join('；')}` : '',
    `本轮路线：${iter.approach.name}${iter.approach.rationale ? `（理由：${iter.approach.rationale}）` : ''}`,
    `必须交付的最小可验证单元：${iter.approach.minimalUnit || stage?.goal || '可运行的最小实验'}`,
    '严格限定范围：只实现上面这个最小可验证单元并跑通它。不要执行计划里的后续阶段，不要扩展额外实验，不要搭不必要的框架。宁可小而对，也不要大而未完。',
    iter.n === 1 ? '这是第 1 轮实现。' : `这是第 ${iter.n} 轮返工。上一轮审查未通过，具体缺陷如下，必须逐条修复：\n${defects.map((d, i) => `${i + 1}. [${d.severity}] ${d.issue}${d.file ? ` @ ${d.file}${d.line ? `:${d.line}` : ''}` : ''}${d.fix ? ` 建议：${d.fix}` : ''}`).join('\n')}`,
    domain ? `可用工具链：${(domain.toolchain ?? []).map((x) => `${x.name}（${x.purpose?.zh ?? ''}）`).join('；')}` : '',
    '请在当前工作目录真实地创建/修改代码文件，并运行必要的命令验证它能跑。',
    '完成后用 JSON 汇报：{"summary":"做了什么","files":["路径"],"commands":[{"command":"...","exitCode":0,"note":"..."}],"results":"实际观察到的结果","blockers":["..."]}',
  ]
    .filter(Boolean)
    .join('\n\n');

  let mode = 'unknown';
  const reply = await executor.task({
    agent: coder,
    phase: 'implement',
    prompt: buildWorkerBrief(coder, run, prompt, 'zh', await knowledgeFor(ctx, 'coder')),
    label: `C-实现-第${iter.n}轮`,
    cwd: run.cwd,
    maxIterations: 40,
    onMode: (value) => { mode = value; },
  });
  run.counts.tasks += 1;
  const parsed = structured(run, reply);
  iter.implement = {
    mode,
    summary: toText(pickDeep(parsed, ['summary', '总结', '摘要', '做了什么'])) || clip(reply, 1200),
    files: toList(pickDeep(parsed, ['files', '文件', '改动文件'])).filter((f) => f.length < 400),
    commands: asArray(pickDeep(parsed, ['commands', '命令', '执行命令'])).map((c) => ({
      command: toText(pickField(c, ['command', '命令'])),
      exitCode: Number.isFinite(Number(pickField(c, ['exitCode', 'exit_code', '退出码', 'exit'])))
        ? Number(pickField(c, ['exitCode', 'exit_code', '退出码', 'exit']))
        : null,
      note: toText(pickField(c, ['note', '说明', '备注'])),
    })),
    results: toText(pickDeep(parsed, ['results', '结果', '实际结果'])),
    blockers: toList(pickDeep(parsed, ['blockers', '阻碍', '阻塞项'])),
    raw: clip(reply, 5000),
  };
  log(run, 'coder', 'task', `C 完成第 ${iter.n} 轮实现：${iter.implement.summary.slice(0, 200)}`, {
    files: iter.implement.files,
  });
  run.phase = 'critique';
  return { run, done: false, awaiting: false };
}

function previousDefects(run) {
  for (let i = run.iterations.length - 2; i >= 0; i -= 1) {
    const d = run.iterations[i]?.review?.defects;
    if (d?.length) return d;
  }
  return [];
}

async function stepCritique(ctx) {
  const { run, executor } = ctx;
  const iter = currentIteration(run);
  const critic = coreRole('critic');
  const reply = await executor.turn({
    agent: critic,
    phase: 'critique',
    temperature: 0.4,
    system: buildAgentSystem(critic, run, {
      knowledge: await knowledgeFor(ctx, 'critic'),
      agenda: '对本轮实现做对抗性批评，指出最可能让结论不可信的问题',
      agendaQuestions: ['最可能失败的地方在哪？', '有哪些未经验证的假设？', '是否过度声称？'],
      rules: ['必须给出具体、可操作的问题，不要泛泛而谈', '最多列 5 条，按严重度排序'],
    }),
    user: [
      `研究方向：${run.direction?.title}`,
      `成功判据：${(run.direction?.successCriteria ?? []).join('；')}`,
      `本轮实现摘要：${iter.implement?.summary}`,
      iter.implement?.files?.length ? `改动文件：${iter.implement.files.join(', ')}` : '',
      iter.implement?.results ? `实际结果：${iter.implement.results}` : '',
      iter.implement?.commands?.length ? `执行命令：${iter.implement.commands.map((c) => `${c.command} (exit ${c.exitCode})`).join('; ')}` : '',
      '输出 JSON：{"issues":[{"severity":"blocker|major|minor","issue":"...","why":"..."}]}',
    ]
      .filter(Boolean)
      .join('\n'),
  });
  run.counts.turns += 1;
  const parsed = structured(run, reply);
  iter.critique = {
    issues: asArray(pickDeep(parsed, ['issues', '问题', 'issuesList'])).map((i) => ({
      severity: normSeverity(pickField(i, ['severity', '严重度', '级别'])),
      issue: toText(pickField(i, ['issue', '问题', '描述'])),
      why: toText(pickField(i, ['why', '原因', '影响'])),
    })),
    raw: clip(reply, 3000),
  };
  log(run, 'critic', 'message', `批评者提出 ${iter.critique.issues.length} 条问题`, {
    issues: iter.critique.issues.map((i) => `[${i.severity}] ${i.issue}`),
  });
  run.phase = 'verify';
  return { run, done: false, awaiting: false };
}

async function stepVerify(ctx, deps) {
  const { run, domain, executor } = ctx;
  const iter = currentIteration(run);
  const gates = (domain?.execGates ?? []).slice(0, 3);
  if (!gates.length) {
    iter.execGates = [];
    log(run, 'system', 'phase', '该领域未声明执行闸门，跳过真实执行校验');
    run.phase = 'review';
    return { run, done: false, awaiting: false };
  }
  if (!executor.exec) {
    iter.execGates = gates.map((g) => ({
      id: g.id,
      label: g.label?.zh ?? g.id,
      command: g.command,
      exitCode: null,
      passed: false,
      skipped: true,
      outputTail: '当前运行环境不支持执行命令，执行闸门记为未通过。',
    }));
    log(run, 'system', 'phase', '执行器不可用：执行闸门记为未通过');
    run.phase = 'review';
    return { run, done: false, awaiting: false };
  }
  iter.execGates = [];
  for (const g of gates) {
    const res = await executor.exec({ command: g.command, cwd: run.cwd });
    run.counts.execs += 1;
    const passed = res.exitCode === 0;
    iter.execGates.push({
      id: g.id,
      label: g.label?.zh ?? g.id,
      command: g.command,
      exitCode: res.exitCode,
      passed,
      outputTail: clip(String(res.stdout || '') + String(res.stderr || ''), 2000),
    });
    log(run, 'system', 'exec', `执行闸门 ${g.id}: ${g.command} → exit ${res.exitCode}（${passed ? 'PASS' : 'FAIL'}）`);
  }
  run.phase = 'review';
  return { run, done: false, awaiting: false };
}

async function stepReview(ctx) {
  const { run, domain, executor } = ctx;
  const iter = currentIteration(run);
  const reviewer = coreRole('reviewer');
  const rubric = deps_rubric(run, domain);
  const reviewPrompt = [
    `研究方向：${run.direction?.title}`,
    `成功判据：${(run.direction?.successCriteria ?? []).join('；')}`,
    `本轮路线：${iter.approach.name}`,
    `C 的实现摘要：${iter.implement?.summary}`,
    iter.implement?.files?.length ? `改动文件：${iter.implement.files.join(', ')}` : '',
    iter.implement?.results ? `C 报告的实际结果：${iter.implement.results}` : '',
    iter.critique?.issues?.length ? `批评者提出的问题：${iter.critique.issues.map((i) => `[${i.severity}] ${i.issue}`).join('；')}` : '',
    iter.execGates?.length ? `真实执行结果：${iter.execGates.map((e) => `${e.id} exit=${e.exitCode} ${e.passed ? 'PASS' : 'FAIL'}`).join('; ')}` : '',
    `评分 rubric（每项 0-10 整数）：${rubric.map((r) => `${r.id}(${r.label?.zh ?? r.id}, weight=${r.weight.toFixed(2)}): ${r.description?.zh ?? ''}`).join(' | ')}`,
    '请客观评分，不要因为 C 声称成功就相信它。若真实执行失败，正确性与可复现性必须扣分。',
    '输出 JSON：{"scores":{"<rubric id>":<0-10>},"defects":[{"severity":"blocker|major|minor","file":"...","line":0,"issue":"...","fix":"..."}],"verdict":"pass|revise","summary":"..."}',
  ]
    .filter(Boolean)
    .join('\n\n');

  const brief = buildWorkerBrief(reviewer, run, reviewPrompt, 'zh', await knowledgeFor(ctx, 'reviewer'));
  let mode = 'unknown';
  const input = { agent: reviewer, phase: 'review', prompt: brief, label: `D-审查-第${iter.n}轮`,
    cwd: run.cwd, onMode: (value) => { mode = value; } };
  const reply = await executor.review
    ? await executor.review({ ...input, rubric })
    : await executor.task(input);
  run.counts.tasks += 1;

  const parsed = structured(run, reply);
  const rawScores = pickDeep(parsed, ['scores', '评分', '打分', 'rubricScores']) ?? {};
  const scores = {};
  let weighted = 0;
  for (const item of rubric) {
    const direct = pickField(rawScores, [item.id]);
    const byLabel = pickField(rawScores, [item.label?.zh, item.label?.en]);
    const s = clampScore(direct ?? byLabel ?? 0);
    scores[item.id] = s;
    weighted += (s / 10) * item.weight * 100;
  }
  iter.review = {
    mode,
    scores,
    weightedScore: Math.round(weighted * 10) / 10,
    defects: asArray(pickDeep(parsed, ['defects', '缺陷', '问题', 'issues'])).map((d) => ({
      severity: normSeverity(pickField(d, ['severity', '严重度', '级别'])),
      file: toText(pickField(d, ['file', '文件', 'path'])) || null,
      line: Number.isFinite(Number(pickField(d, ['line', '行', '行号']))) ? Number(pickField(d, ['line', '行', '行号'])) : null,
      issue: toText(pickField(d, ['issue', '缺陷', '问题', '描述'])),
      fix: toText(pickField(d, ['fix', '修复', '建议'])) || null,
    })),
    verdict: /pass|通过/i.test(toText(pickDeep(parsed, ['verdict', '判定', '结论']))) ? 'pass' : 'revise',
    summary: toText(pickDeep(parsed, ['summary', '总结', '摘要'])),
    raw: clip(reply, 4000),
  };
  log(run, 'reviewer', 'message', `D 完成第 ${iter.n} 轮审查：加权 ${iter.review.weightedScore}/100，${iter.review.defects.length} 条缺陷`, {
    scores,
    weightedScore: iter.review.weightedScore,
  });
  run.phase = 'gate-loop';
  return { run, done: false, awaiting: false };
}

function deps_rubric(run, domain) {
  return resolveRubric(run, domain);
}

function stepGateLoop({ run, domain }) {
  const iter = currentIteration(run);
  const rubric = resolveRubric(run, domain);
  const decision = evaluateGates(iter, rubric, run.config);
  iter.gate = decision;
  iter.endedAt = Date.now();

  for (const g of decision.gates) {
    log(run, 'system', 'gate', `${g.id}: ${g.passed ? 'PASS' : 'FAIL'} — ${g.detail}`);
  }

  if (decision.passed) {
    log(run, 'system', 'phase', `第 ${iter.n} 轮通过全部闸门，进入报告阶段`);
    run.phase = 'report';
    return { run, done: false, awaiting: false };
  }

  if (iter.n >= run.brief.maxIterations) {
    if (run.config.failOnExhausted) {
      run.status = 'failed';
      run.error = `循环 ${iter.n} 轮仍未通过闸门：${decision.reasons.join('；')}`;
      log(run, 'system', 'error', run.error);
      return { run, done: true, awaiting: false };
    }
    log(run, 'system', 'phase', `已达 ${iter.n} 轮上限，带着未通过的闸门进入报告阶段`);
    run.phase = 'report';
    return { run, done: false, awaiting: false };
  }

  log(run, 'system', 'phase', `第 ${iter.n} 轮未通过（${decision.reasons.join('；')}），回炉返工`);
  startIteration(run);
  return { run, done: false, awaiting: false };
}

/* -- report --------------------------------------------------------- */

async function stepReport(ctx) {
  const { run, executor } = ctx;
  const pi = coreRole('principal');
  const passed = run.iterations.filter((i) => i.gate?.passed);
  const last = currentIteration(run);
  const reply = await executor.turn({
    agent: pi,
    phase: 'report',
    temperature: 0.3,
    system: buildAgentSystem(pi, run, {
      knowledge: await knowledgeFor(ctx, 'principal'),
      agenda: '汇总整个研究过程，产出最终研究报告',
      agendaQuestions: ['研究结论是什么？', '证据强度如何？', '有哪些局限与后续工作？'],
      rules: ['只声称实际证据支持的内容', '明确区分已验证与未验证'],
    }),
    user: [
      `研究问题：${run.brief.normalized?.question ?? run.brief.goal}`,
      `成功判据：${(run.direction?.successCriteria ?? []).join('；')}`,
      `共进行 ${run.iterations.length} 轮 C↔D 循环，其中 ${passed.length} 轮通过全部闸门。`,
      ...run.iterations.map(
        (i) => `第 ${i.n} 轮（${i.approach.name}）：加权 ${i.review?.weightedScore ?? 'n/a'}，闸门${i.gate?.passed ? '通过' : '未通过'}，缺陷 ${i.review?.defects?.length ?? 0} 条`,
      ),
      last?.implement?.results ? `最后一轮 C 自述（${last.implement.mode ?? 'unknown'}）：${last.implement.results}` : '',
      ...run.iterations.flatMap((i) => (i.execGates ?? [])
        .filter((gate) => !gate.skipped && Number.isInteger(gate.exitCode))
        .map((gate) => `第 ${i.n} 轮执行器观测：${gate.id} ${gate.command} → exit ${gate.exitCode}`)),
      '只有执行器观测能证明对应闸门的实际执行，角色自述如实归因。',
      '输出 JSON：{"summary":"...","findings":["..."],"limitations":["..."],"nextSteps":["..."],"artifacts":["文件路径"]}',
    ]
      .filter(Boolean)
      .join('\n'),
  });
  run.counts.turns += 1;
  const parsed = structured(run, reply);
  run.report = {
    summary: toText(pickDeep(parsed, ['summary', '总结', '摘要', '结论'])) || clip(reply, 3000),
    findings: toList(pickDeep(parsed, ['findings', '主要发现', '发现', '结论'])),
    limitations: toList(pickDeep(parsed, ['limitations', '局限', '局限性'])),
    nextSteps: toList(pickDeep(parsed, ['nextSteps', 'next_steps', '后续工作', '下一步'])),
    artifacts: toList(pickDeep(parsed, ['artifacts', '产出文件', '交付物', '产出'])),
    iterationsUsed: run.iterations.length,
    iterationsPassed: passed.length,
    finalWeightedScore: last?.review?.weightedScore ?? null,
    generatedAt: Date.now(),
  };
  const anyPassed = passed.length > 0;
  run.status = anyPassed ? 'passed' : 'failed';
  run.phase = 'done';
  log(run, 'principal', 'phase', anyPassed ? '研究报告已交付（至少一轮通过闸门）' : '研究报告已交付（未有任何一轮通过全部闸门）');
  return { run, done: true, awaiting: false };
}

/* ------------------------------------------------------------------ */
/* public drivers                                                      */
/* ------------------------------------------------------------------ */

/**
 * Run steps until the run terminates, parks at a gate, or the budget is hit.
 * `maxSteps` protects against a step function that never advances.
 */
export async function advanceRun(run, executor, deps = {}, options = {}) {
  const maxSteps = options.maxSteps ?? 200;
  let steps = 0;
  let result = { run, done: false, awaiting: false };
  while (steps < maxSteps) {
    if (TERMINAL.has(run.status)) break;
    if (run.status === 'awaiting-gate') break;
    result = await step(run, executor, deps);
    steps += 1;
    if (result.done || result.awaiting) break;
    if (options.signal?.aborted) {
      run.status = 'stopped';
      run.error = '被中止';
      log(run, 'system', 'error', '运行被中止');
      break;
    }
  }
  if (steps >= maxSteps && !TERMINAL.has(run.status) && run.status !== 'awaiting-gate') {
    run.status = 'error';
    run.error = `步进预算耗尽（${maxSteps} 步）`;
    log(run, 'system', 'error', run.error);
  }
  return { ...result, steps };
}

/** Human approves the pending gate; the run continues from the next phase. */
export function approveGate(run, note = '') {
  if (run.status !== 'awaiting-gate' || !run.gate) {
    return { ok: false, error: '当前没有待确认的闸门' };
  }
  const gateId = run.gate.id;
  log(run, 'human', 'gate', `人类研究员确认了闸门「${gateId}」${note ? `：${note}` : ''}`);
  // Clear rather than keep a resolved gate: a lingering `run.gate` made the UI
  // and the status text claim the run was still parked while it was working.
  run.gate = null;
  run.status = 'running';
  return { ok: true, gateId };
}

/** Human rejects the pending gate and supplies a correction that is folded in. */
export function rejectGate(run, corrections = '', note = '') {
  if (run.status !== 'awaiting-gate' || !run.gate) {
    return { ok: false, error: '当前没有待确认的闸门' };
  }
  const gateId = run.gate.id;
  const text = String(corrections ?? '').trim();
  log(run, 'human', 'gate', `人类研究员驳回了闸门「${gateId}」${text ? `，修改意见：${text}` : ''}`);
  if (text) {
    run.brief.notes = [run.brief.notes, `人类在闸门 ${gateId} 的修改意见：${text}`].filter(Boolean).join('\n');
  }
  run.gate = null;
  run.status = 'running';
  // Roll back to re-derive the document that was rejected.
  if (gateId === 'direction') {
    run.direction = null;
    run.phase = 'direction';
  } else {
    run.plan = null;
    run.phase = 'plan';
  }
  return { ok: true, gateId, redo: run.phase };
}

export function stopRun(run, reason = '人类研究员终止') {
  if (TERMINAL.has(run.status)) return { ok: false, error: '运行已结束' };
  run.status = 'stopped';
  run.error = reason;
  run.gate = null;
  log(run, 'human', 'error', reason);
  return { ok: true };
}

/** Compact snapshot for the HTTP API and the UI. */
export function snapshot(run, options = {}) {
  const includeEvents = options.events !== false;
  return {
    id: run.id,
    status: run.status,
    phase: run.phase,
    iteration: run.iteration,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    brief: run.brief,
    direction: run.direction,
    roster: run.roster.map((r) => ({ id: r.id, tier: r.tier, title: r.title })),
    plan: run.plan,
    iterations: run.iterations.map((i) => ({
      n: i.n,
      startedAt: i.startedAt,
      endedAt: i.endedAt,
      approach: i.approach,
      implement: i.implement
        ? { mode: i.implement.mode, summary: i.implement.summary, files: i.implement.files,
            commands: i.implement.commands, results: i.implement.results, blockers: i.implement.blockers }
        : null,
      critique: i.critique ? { issues: i.critique.issues } : null,
      execGates: (i.execGates ?? []).map((e) => ({
        id: e.id,
        label: e.label,
        command: e.command,
        exitCode: e.exitCode,
        passed: e.passed,
        skipped: e.skipped ?? false,
      })),
      review: i.review
        ? {
            mode: i.review.mode,
            scores: i.review.scores,
            weightedScore: i.review.weightedScore,
            defects: i.review.defects,
            verdict: i.review.verdict,
            summary: i.review.summary,
          }
        : null,
      gate: i.gate ? { passed: i.gate.passed, gates: i.gate.gates, reasons: i.gate.reasons } : null,
    })),
    gate: run.gate,
    report: run.report,
    error: run.error,
    counts: run.counts,
    config: run.config,
    knowledgeUsage: run.knowledgeUsage ?? [],
    events: includeEvents ? run.events.slice(-120) : undefined,
  };
}

const PHASE_LABELS = {
  intake: { zh: '研究问题规范化', en: 'Normalise the question' },
  direction: { zh: 'A 定方向', en: 'A sets direction' },
  'gate-direction': { zh: '闸门 1', en: 'Gate 1' },
  roster: { zh: '组建团队', en: 'Team formation' },
  plan: { zh: 'B 制定计划', en: 'B plans' },
  'gate-plan': { zh: '闸门 2', en: 'Gate 2' },
  implement: { zh: 'C 写代码', en: 'C implements' },
  critique: { zh: '批评者审查', en: 'Critic reviews' },
  verify: { zh: '真实执行校验', en: 'Verify by execution' },
  review: { zh: 'D 代码审查', en: 'D reviews' },
  'gate-loop': { zh: '多重闸门判定', en: 'Multi-gate decision' },
  report: { zh: '生成研究报告', en: 'Report' },
  done: { zh: '完成', en: 'Done' },
};

export function phaseLabel(phase) {
  return PHASE_LABELS[phase] ?? { zh: phase, en: phase };
}

export { CORE_ROLES, buildRoster, normSeverity, toText, toList, pickDeep, repairJson };
