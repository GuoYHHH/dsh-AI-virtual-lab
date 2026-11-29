/**
 * Virtual Lab — Host half.
 *
 * Registers:
 *   - the `virtual_lab` agent tool (start / status / approve / reject / stop / domains)
 *   - the run registry, executor bridge and on-disk persistence
 *   - the read + action HTTP routes the Client panel polls
 *
 * The research logic itself lives in `lib/engine.js` and is DSH-agnostic. This
 * file is the adapter: it turns the engine's three side-effect needs
 * (lightweight LLM turn, real subagent task, real command execution) into the
 * matching DSH calls, and degrades honestly when one is unavailable.
 */

import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { join, isAbsolute } from 'node:path';

import {
  createRun,
  step,
  approveGate,
  rejectGate,
  stopRun,
  snapshot,
  resolveRubric,
  TERMINAL,
  phaseLabel,
  newRunId,
  log,
} from './lib/engine.js';
import { listDomains, resolveDomain, domainContext } from './lib/domains.js';
import { backfillReportCandidates, writeReportCandidates } from './lib/knowledge.js';

/* ------------------------------------------------------------------ */
/* services                                                            */
/* ------------------------------------------------------------------ */

export const inject = ['tools', 'webServer'];

/** Optional service lookup: never throws, returns undefined when absent. */
function svc(ctx, name) {
  try {
    const viaGet = typeof ctx.get === 'function' ? ctx.get(name) : undefined;
    if (viaGet !== undefined) return viaGet;
  } catch {
    /* keep trying the property form */
  }
  try {
    return ctx[name];
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* config                                                              */
/* ------------------------------------------------------------------ */

/**
 * Versioned HTTP prefix for the panel API.
 *
 * Registrations are fibre-owned (see `apply`), so a reload disposes them
 * cleanly. The version segment is belt-and-braces: if an older generation ever
 * leaks a route, a new generation can still claim its own without colliding.
 */
const API_PREFIX = '/virtual-lab/v1/api';

const DEFAULT_CONFIG = {
  /** `providerName` of the built-in in-process spawn provider. */
  subagentProvider: 'spawn',
  maxIterations: 4,
  rubricThreshold: 75,
  minItemScore: 6,
  execGatesRequired: true,
  requireDirectionGate: true,
  requirePlanGate: true,
  exposeHttp: true,
  maxStepsPerPump: 250,
  execTimeoutMs: 180000,
  maxRuns: 24,
  /**
   * Token budget for one lightweight turn. Planning turns emit a whole JSON
   * plan, and a too-small cap silently truncates it, which used to degrade the
   * run to default values.
   */
  turnMaxTokens: 12000,
  /**
   * `delivery` for a plugin-spawned child. `'parent'` is the value the built-in
   * in-process provider accepts from a plugin context; `'caller'` is rejected
   * there. Do not retry with the other value — see `spawnTask`.
   */
  subagentDelivery: 'parent',
  /** Wall-clock ceiling for one real subagent task before it is abandoned. */
  subagentTimeoutMs: 30 * 60 * 1000,
  llm: null,
};

function mergeConfig(config) {
  return { ...DEFAULT_CONFIG, ...(config && typeof config === 'object' ? config : {}) };
}

/* ------------------------------------------------------------------ */
/* run registry                                                        */
/* ------------------------------------------------------------------ */

const runs = new Map();
const order = [];

/**
 * Diagnostics: how many times the Client asked for run state, and from which
 * Origin. A silent zero here means the page cannot reach this HTTP route at
 * all (for example when it is served from a custom `dsh-app://` scheme), which
 * otherwise looks identical to "the plugin renders nothing".
 */
let statePolls = 0;
let lastPollOrigin = null;

function remember(record, maxRuns) {
  runs.set(record.run.id, record);
  order.push(record.run.id);
  while (order.length > maxRuns) {
    const old = order.shift();
    const stale = runs.get(old);
    if (!stale) continue;
    if (stale.busy) stale.evicted = true;
    else runs.delete(old);
  }
}

function runsForSession(sessionId) {
  const out = [];
  for (const id of order) {
    const rec = runs.get(id);
    if (rec && rec.sessionId === sessionId) out.push(rec);
  }
  return out.reverse();
}

function newestRun(sessionId) {
  const list = runsForSession(sessionId);
  return list.length ? list[0] : null;
}

/* ------------------------------------------------------------------ */
/* persistence                                                         */
/* ------------------------------------------------------------------ */

function persist(record) {
  const payload = JSON.stringify({
    savedAt: Date.now(), sessionId: record.sessionId, cwd: record.cwd, snapshot: snapshot(record.run),
  }, null, 2);
  const previous = record.savePromise ?? Promise.resolve();
  record.savePromise = previous.then(() => writeSnapshot(record.cwd, record.run.id, payload));
  return record.savePromise;
}

async function writeSnapshot(cwd, id, payload) {
  const dir = join(cwd, '.virtual-lab');
  const temp = join(dir, `.${id}.${randomUUID()}.tmp`);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(temp, payload, { encoding: 'utf8', flag: 'wx' });
    const destination = join(dir, `${id}.json`);
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(temp, destination);
        break;
      } catch (error) {
        if (attempt >= 7 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        await delay(2 ** Math.min(attempt + 2, 6) + Math.floor(Math.random() * 13));
      }
    }
    return true;
  } catch {
    /* persistence is a convenience; never fail research because a disk write failed */
    return false;
  } finally {
    try {
      await rm(temp, { force: true });
    } catch {
      /* temporary snapshot cleanup is best-effort */
    }
  }
}

function loadRunSummaries(cwd) {
  try {
    const dir = join(cwd, '.virtual-lab');
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((n) => n.endsWith('.json'))
      .slice(0, 200)
      .map((n) => {
        try {
          const parsed = JSON.parse(readFileSync(join(dir, n), 'utf8'));
          return {
            id: parsed?.snapshot?.id ?? n.replace(/\.json$/, ''),
            status: parsed?.snapshot?.status,
            goal: parsed?.snapshot?.brief?.goal,
            updatedAt: parsed?.savedAt,
            sessionId: parsed?.sessionId,
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* executor bridge                                                     */
/* ------------------------------------------------------------------ */

function resolveSelection(ctx, config) {
  if (config.llm && config.llm.provider && config.llm.model) return config.llm;
  try {
    const svcObj = svc(ctx, 'agentDefaultModel');
    const sel = svcObj?.currentSelection?.();
    if (sel && sel.provider && sel.model) return { provider: sel.provider, model: sel.model };
  } catch {
    /* fall through */
  }
  return null;
}

function resolveSubagentProvider(ctx, config) {
  const subagents = svc(ctx, 'subagents');
  const candidates = [config.subagentProvider, 'spawn', 'fork'].filter(Boolean);
  for (const name of candidates) {
    try {
      if (subagents?.getProvider?.(name)) return name;
    } catch {
      /* keep probing */
    }
  }
  return null;
}

function textOf(contentBlocks) {
  return (contentBlocks ?? [])
    .map((b) => {
      if (typeof b === 'string') return b;
      if (b && b.type === 'text') return b.text ?? '';
      if (b && typeof b.text === 'string') return b.text;
      return '';
    })
    .join('\n')
    .trim();
}

function makeExecutor(ctx, config, record, signal) {
  const caps = record.caps;

  async function turn({ agent, phase, system, user, temperature, maxTokens }) {
    const llm = svc(ctx, 'llm');
    if (!llm?.stream) throw new Error('current profile has no available llm service, so lightweight turns cannot run.');
    const selection = resolveSelection(ctx, config);
    if (!selection) {
      throw new Error('cannot determine a default model: pick one in Settings, or set llm.provider and llm.model in this plugin\'s config.');
    }

    let text = '';
    let failure = null;
    for await (const chunk of llm.stream({
      provider: selection.provider,
      model: selection.model,
      system: String(system ?? ''),
      messages: [{ role: 'user', content: [{ type: 'text', text: String(user ?? '') }] }],
      temperature,
      maxTokens: maxTokens ?? config.turnMaxTokens ?? 8000,
      signal,
    })) {
      if (!chunk) continue;
      if (chunk.type === 'text-delta') text += chunk.text ?? '';
      else if (chunk.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
        failure = chunk.reason.failure;
      }
    }
    void agent;
    void phase;
    if (failure) throw new Error(failure.message || 'model call failed');
    if (!text.trim()) throw new Error('model returned empty text');
    return text;
  }

  async function spawnTask({ agent, prompt, label, cwd }) {
    const subagents = svc(ctx, 'subagents');
    if (!subagents?.startActivation) throw new Error('current profile has no subagents service.');
    const provider = resolveSubagentProvider(ctx, config) ?? record.spawnProvider;
    if (!provider) throw new Error('no subagent provider available, so a real child agent cannot start.');
    const parent = record.parent;
    if (!parent) throw new Error('no initiating agent recorded, so a child agent cannot be derived.');

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });

    const base = {
      provider,
      label: String(label ?? 'virtual-lab task'),
      prompt: [{ type: 'text', text: String(prompt) }],
      parent,
      signal: controller.signal,
      cwd: cwd ?? record.cwd,
      maxDepth: 1,
    };

    let activation = null;
    // One attempt only. Retrying `startActivation` with a second `delivery`
    // value looks harmless but is not idempotent: when the first call is
    // rejected after the child was already created, the retry starts a SECOND
    // child that runs the same task. The observed release is `'parent'`, and
    // the value is configurable because it is the one field whose accepted
    // enum we cannot probe without spawning.
    const delivery = config.subagentDelivery === 'caller' ? 'caller' : 'parent';
    try {
      activation = await subagents.startActivation({ ...base, delivery });
    } catch (error) {
      throw new Error(`startActivation(provider="${provider}", delivery="${delivery}") failed: ${String(error?.message ?? error)}`);
    }
    caps.subagents = true;
    // Record every spawn: a second child for one step is exactly the kind of
    // silent duplication that doubles cost, so it must be visible in the log.
    log(record.run, agent?.tier === 'reviewer' ? 'reviewer' : 'coder', 'task', `启动子 agent：${base.label}（${provider}）`);

    try {
      const result = await activation.result;
      if (result?.stopReason === 'error' || result?.stopReason === 'aborted') {
        throw new Error(result?.diagnostic || `child agent finished with ${result.stopReason}`);
      }
      const text = textOf(result?.output);
      if (!text) throw new Error('child agent returned no text');
      void agent;
      return text;
    } finally {
      try {
        await activation.dispose?.();
      } catch {
        /* disposal is best-effort */
      }
    }
  }

  async function task({ agent, phase, prompt, label, cwd, onMode }) {
    try {
      const reply = await spawnTask({ agent, prompt, label, cwd });
      onMode?.('worker');
      return reply;
    } catch (error) {
      onMode?.('lightweight');
      record.kernelNotes.push(`${label}: subagent unavailable (${String(error?.message ?? error)}); fell back to a lightweight turn`);
      caps.degraded = true;
      const fallbackSystem = `You are acting as "${agent?.title?.en ?? 'a research agent'}". This environment cannot start a real child agent, so you may only reason from given information. Never claim you executed a command or produced a real experimental result.`;
      return await turn({
        agent,
        phase,
        system: fallbackSystem,
        user: `${prompt}\n\nNOTE: you cannot actually execute commands. Leave the "files" and "commands" fields empty and state explicitly in "blockers" that nothing was really executed.`,
        temperature: 0.3,
      });
    }
  }

  async function exec({ command, cwd }) {
    const subprocess = svc(ctx, 'subprocess');
    if (!subprocess?.spawn) throw new Error('current profile has no subprocess service.');
    caps.execs = true;

    let platform = process.platform === 'win32' ? 'windows' : 'posix';
    let shell = null;
    try {
      const env = await subprocess.terminalEnvironment();
      if (env?.platform) platform = env.platform;
      if (env?.defaultShell) shell = env.defaultShell;
    } catch {
      /* keep defaults */
    }

    let argv;
    if (platform === 'windows') {
      const s = shell ?? 'cmd.exe';
      const lower = s.toLowerCase();
      argv = lower.includes('powershell') || lower.includes('pwsh')
        ? [s, '-NoProfile', '-NonInteractive', '-Command', command]
        : [s, '/d', '/s', '/c', command];
    } else {
      argv = [shell ?? '/bin/sh', '-c', command];
    }

    let exe = argv[0];
    try {
      const resolved = await subprocess.resolveExecutable(argv[0]);
      if (resolved) exe = resolved;
    } catch {
      /* let spawn report the failure */
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.execTimeoutMs);
    try {
      const handle = subprocess.spawn({
        argv: [exe, ...argv.slice(1)],
        cwd: cwd && isAbsolute(cwd) ? cwd : record.cwd,
        stdio: { stdin: 'ignore', stdout: { maxBytes: 65536 }, stderr: { maxBytes: 65536 } },
        graceMs: 5000,
        signal: controller.signal,
      });
      const outcome = await handle.done;
      const read = (reader) => {
        try {
          return reader?.readFrom(0)?.text ?? '';
        } catch {
          return '';
        }
      };
      return {
        exitCode: outcome?.exitCode ?? (outcome?.signal ? 124 : 1),
        stdout: read(handle.collected?.stdout),
        stderr: read(handle.collected?.stderr),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return { now: () => Date.now(), turn, task, exec };
}

/* ------------------------------------------------------------------ */
/* pumping the engine                                                  */
/* ------------------------------------------------------------------ */

async function pump(record) {
  if (record.busy) {
    record.pumpRequested = true;
    return;
  }
  record.busy = true;
  record.pumpRequested = false;
  const { run, executor, deps, controller } = record;
  let steps = 0;
  let savedReport;
  try {
    while (steps < record.config.maxStepsPerPump) {
      if (TERMINAL.has(run.status) || run.status === 'awaiting-gate') break;
      if (controller.signal.aborted) {
        stopRun(run, 'run aborted');
        break;
      }
      const result = await step(run, executor, deps);
      steps += 1;
      const saved = await persist(record);
      if (saved && run.report) savedReport = run.report;
      if (result.done || result.awaiting) break;
    }
    if (steps >= record.config.maxStepsPerPump && !TERMINAL.has(run.status) && run.status !== 'awaiting-gate') {
      run.status = 'error';
      run.error = `step budget exhausted (${record.config.maxStepsPerPump})`;
    }
  } catch (error) {
    run.status = 'error';
    run.error = String(error?.message ?? error);
  } finally {
    const saved = Boolean(savedReport && savedReport === run.report) || await persist(record);
    if (run.report && saved) {
      try {
        await writeReportCandidates({
          wikiRoot: deps.wikiRoot,
          run: { ...snapshot(run, { events: false }), cwd: record.cwd },
        });
      } catch (error) {
        const message = `候选经验写入失败（${run.id}）：${String(error?.message ?? error)}`;
        record.knowledgeError = message;
        log(run, 'system', 'knowledge', message);
        await persist(record);
      }
    }
    record.busy = false;
    if (record.evicted) runs.delete(run.id);
    else if (record.pumpRequested && run.status === 'running') void pump(record);
  }
}

function waitForRecord(record, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tick = () => {
      const { run } = record;
      if (TERMINAL.has(run.status) || run.status === 'awaiting-gate') return resolve();
      if (Date.now() > deadline) return resolve();
      setTimeout(tick, 900);
    };
    tick();
  });
}

/* ------------------------------------------------------------------ */
/* UI projections                                                      */
/* ------------------------------------------------------------------ */

function uiSnapshot(record) {
  const snap = snapshot(record.run);
  snap.rubric = resolveRubric(record.run, record.domain);
  snap.phaseLabel = phaseLabel(record.run.phase);
  snap.domainId = record.domain?.id ?? null;
  snap.domainLabel = record.domain?.label ?? null;
  snap.kernel = {
    subagents: Boolean(record.caps.subagents),
    degraded: Boolean(record.caps.degraded),
    execs: Boolean(record.caps.execs),
    notes: record.kernelNotes.slice(-8),
  };
  return snap;
}

function runSummary(record) {
  const run = record.run;
  const last = run.iterations[run.iterations.length - 1];
  return {
    id: run.id,
    status: run.status,
    phase: run.phase,
    iteration: run.iteration,
    goal: run.brief?.goal,
    domainId: record.domain?.id ?? null,
    updatedAt: run.updatedAt,
    createdAt: run.createdAt,
    score: last?.review?.weightedScore ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* the tool                                                            */
/* ------------------------------------------------------------------ */

const TOOL_DESCRIPTION = [
  'Run a multi-agent research institute on a real research goal.',
  '',
  'A principal investigator (A) fixes the direction and success criteria, a research planner (B) produces the plan, and then a coder (C) and a code reviewer (D) iterate: C writes and runs real code, a scientific critic attacks it, the domain\'s real execution gates run, D scores it against the domain rubric, and a four-gate decision either passes it or feeds the concrete defects back to C for another round. Domain scientist agents are added per research area.',
  '',
  'Two human gates interrupt the run: one after the direction, one after the plan. The run parks there, and a live card appears in the conversation; the user confirms or rejects in that card, or you call this tool with action "approve" / "reject".',
  '',
  'Domains: general-cs, deep-learning, computer-vision, nlp, medical-ai, autonomous-driving, robotics, systems. Omit `domain` to auto-match from the goal text.',
  '',
  'Actions: "start" launches a run and returns at once (it continues in the background); "status" reports progress; "approve"/"reject" resolve a parked gate; "stop" aborts; "domains" lists the templates; "backfill" recreates missing Wiki candidates from a saved run in this project.',
].join('');

const ACTIONS = ['start', 'status', 'approve', 'reject', 'stop', 'domains', 'backfill'];

async function cwdFor(ctx, agent) {
  const wd = svc(ctx, 'workingDirectory');
  if (wd && agent) {
    // `ensure(agent)` is the agent-facing accessor; `get(session)` wants a
    // Session and silently yields nothing when handed an Agent.
    try {
      const dir = await wd.ensure(agent);
      if (dir) return String(dir);
    } catch {
      /* fall through */
    }
  }
  try {
    const dir = wd?.defaultDirectory;
    if (dir) return String(dir);
  } catch {
    /* fall through */
  }
  return process.cwd();
}

async function startRun(ctx, config, exec, args) {
  const goal = String(args?.goal ?? '').trim();
  if (!goal) return { ok: false, message: 'Missing `goal`: describe what to research.' };

  const requestedDomain = args?.domain ? String(args.domain) : undefined;
  const matched = resolveDomain(goal, requestedDomain);
  if (!matched.domain) {
    return { ok: false, message: `Unknown domain "${requestedDomain}". Call with action:"domains" to list them.` };
  }

  const cwd = await cwdFor(ctx, exec.agent);
  const runId = newRunId();
  const requestedIterations = Number(args?.maxIterations);
  const maxIterations =
    Number.isFinite(requestedIterations) && requestedIterations > 0
      ? Math.min(12, Math.floor(requestedIterations))
      : config.maxIterations;

  const run = createRun({
    id: runId,
    cwd,
    brief: {
      goal,
      domainId: matched.domain.id,
      constraints: args?.constraints ? String(args.constraints) : '',
      maxIterations,
    },
    config: {
      maxIterations,
      rubricThreshold: config.rubricThreshold,
      minItemScore: config.minItemScore,
      execGatesRequired: config.execGatesRequired,
      requireDirectionGate: config.requireDirectionGate,
      requirePlanGate: config.requirePlanGate,
    },
  });

  const domain = domainContext(matched.domain);
  const record = {
    run,
    sessionId: String(exec.agent?.id ?? ''),
    parent: exec.agent ?? null,
    cwd,
    domain,
    config,
    caps: { subagents: false, execs: false, degraded: false },
    kernelNotes: [],
    spawnProvider: resolveSubagentProvider(ctx, config),
    busy: false,
    evicted: false,
    controller: new AbortController(),
    deps: { domain, wikiRoot: join(cwd, '.virtual-lab', 'wiki') },
  };
  record.executor = makeExecutor(ctx, config, record, record.controller.signal);
  remember(record, config.maxRuns);
  await persist(record);
  void pump(record);

  const scientists = (matched.domain.roles ?? []).length;
  return {
    ok: true,
    runId,
    status: run.status,
    phase: run.phase,
    message: [
      `Started research run ${runId}.`,
      `Domain: ${matched.domain.label?.zh ?? matched.domain.id}${matched.matched?.length ? ` (matched: ${matched.matched.slice(0, 4).join(', ')})` : ''}`,
      `Team: A principal investigator, B planner, C coder, D reviewer, a scientific critic, plus ${scientists} domain scientists = ${5 + scientists} agents.`,
      `Goal: ${goal}`,
      `Kernel: ${record.spawnProvider ? `real subagents (provider "${record.spawnProvider}")` : 'lightweight turns only (no subagent provider found)'}`,
      '',
      'It keeps running in the background and will park at the "direction" gate for confirmation.',
      'Use action:"status" to read progress, or operate it directly on the virtual-lab card in the conversation.',
    ].join('\n'),
  };
}

/* ------------------------------------------------------------------ */
/* apply                                                               */
/* ------------------------------------------------------------------ */

export function apply(ctx, rawConfig) {
  const config = mergeConfig(rawConfig);

  // A linked local bundle cannot resolve `@deepseek-ai/dsh-tools`, so the raw
  // `ToolDefinition` is registered directly. `parameters` and `output.schema`
  // are JSON Schema; the DSL form is only compiled by the `defineTool` helper.
  const tool = {
    name: 'virtual_lab',
    description: TOOL_DESCRIPTION,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ACTIONS,
          description: `What to do; one of ${ACTIONS.join(', ')}.`,
        },
        goal: {
          type: 'string',
          description: 'start: the research goal, specific about the question and the desired outcome.',
        },
        runId: {
          type: 'string',
          description: 'backfill: saved run ID in the current project.',
        },
        domain: {
          type: 'string',
          description: 'start: domain template id. Omit to auto-match from the goal text.',
        },
        constraints: {
          type: 'string',
          description:
            'start: hard constraints such as compute budget, allowed libraries, datasets to use or avoid, or an explicit out-of-scope.',
        },
        maxIterations: {
          type: 'integer',
          description: 'start: maximum C<->D loop rounds before the run reports what it has.',
        },
        note: {
          type: 'string',
          description: 'approve/reject/stop: a short note recorded with the decision.',
        },
        corrections: {
          type: 'string',
          description:
            'reject: what must change. The rejected step (direction or plan) is discarded and re-derived with these corrections.',
        },
        wait: {
          type: 'boolean',
          description: 'approve/reject: wait until the run parks at the next gate or finishes, instead of returning at once.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          runId: { type: 'string' },
          status: { type: 'string' },
          phase: { type: 'string' },
          message: { type: 'string' },
        },
        required: ['ok', 'message'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },

    async execute(args, exec) {
      const action = String(args?.action ?? '').trim();
      if (!ACTIONS.includes(action)) {
        return { ok: false, message: `Unknown action "${action}". Use one of ${ACTIONS.join(', ')}.` };
      }

      if (action === 'domains') {
        const domains = listDomains();
        return {
          ok: true,
          message: [
            `${domains.length} domain templates:`,
            ...domains.map((d) => `- ${d.id} — ${d.label?.zh ?? d.id}: ${d.summary?.zh ?? ''}`),
          ].join('\n'),
        };
      }

      if (action === 'start') return startRun(ctx, config, exec, args);

      if (action === 'backfill') {
        try {
          const cwd = await cwdFor(ctx, exec.agent);
          const files = await backfillReportCandidates({ cwd, runId: args?.runId });
          const live = runs.get(args.runId);
          if (files.length && live?.cwd === cwd) live.knowledgeError = null;
          return { ok: true, runId: args.runId, message: files.length
            ? `Candidates available: ${files.join(', ')}`
            : 'No candidate claims or no Wiki in this project.' };
        } catch (error) {
          return { ok: false, message: String(error?.message ?? error) };
        }
      }

      const sessionId = String(exec.agent?.id ?? '');
      const record = newestRun(sessionId);
      if (!record) {
        return {
          ok: false,
          message: [
            'No run in this session yet. Start one with action:"start".',
            `面板数据面：已被浏览器请求 ${statePolls} 次${lastPollOrigin ? `（最近 Origin: ${lastPollOrigin}）` : ''}`,
          ].join('\n'),
        };
      }
      const { run } = record;

      if (action === 'status') {
        const snap = uiSnapshot(record);
        const lines = [
          `Run ${snap.id}`,
          `Status: ${snap.status} · phase: ${snap.phaseLabel?.zh ?? snap.phase} · iteration ${snap.iteration}`,
          snap.direction?.title ? `Direction: ${snap.direction.title}` : null,
          snap.plan?.approaches?.length ? `Approaches: ${snap.plan.approaches.map((a) => a.name).join(', ')}` : null,
          snap.gate ? `PARKED at the "${snap.gate.id}" gate, waiting for confirmation.` : null,
          snap.iterations.length
            ? `Iterations: ${snap.iterations
                .map((i) => `#${i.n} ${i.review?.weightedScore ?? '—'}/100${i.gate ? (i.gate.passed ? ' PASS' : ' FAIL') : ''}`)
                .join('  ')}`
            : 'Iterations: the C<->D loop has not started yet.',
          snap.report ? `Report: ${String(snap.report.summary).slice(0, 800)}` : null,
          record.knowledgeError ?? null,
          snap.kernel?.degraded ? `Kernel note: ${snap.kernel.notes.slice(-2).join('; ')}` : null,
          run.error ? `Error: ${run.error}` : null,
          `面板数据面：已被浏览器请求 ${statePolls} 次${lastPollOrigin ? `（最近 Origin: ${lastPollOrigin}）` : ''}`,
          '',
          'Live view: the virtual-lab card in the conversation -> "Expand".',
        ].filter(Boolean);
        return { ok: true, runId: snap.id, status: snap.status, phase: snap.phase, message: lines.join('\n') };
      }

      if (action === 'approve' || action === 'reject') {
        const note = String(args?.note ?? '');
        const result =
          action === 'approve'
            ? approveGate(run, note)
            : rejectGate(run, String(args?.corrections ?? ''), note);
        if (!result.ok) return { ok: false, runId: run.id, message: String(result.error) };
        await persist(record);
        void pump(record);
        if (args?.wait === true) await waitForRecord(record, 10 * 60 * 1000);
        const snap = uiSnapshot(record);
        return {
          ok: true,
          runId: snap.id,
          status: snap.status,
          phase: snap.phase,
          message:
            action === 'approve'
              ? `Gate "${result.gateId}" approved. The run continues; current phase: ${snap.phaseLabel?.zh ?? snap.phase}.`
              : `Gate "${result.gateId}" rejected; redoing the ${result.redo} step with your corrections.`,
        };
      }

      // stop
      const result = stopRun(run, args?.note ? String(args.note) : 'stopped by caller');
      if (!result.ok) return { ok: false, runId: run.id, message: String(result.error) };
      record.controller.abort();
      await persist(record);
      return { ok: true, runId: run.id, status: run.status, message: `Stopped run ${run.id}.` };
    },
  };

  const disposeTool = ctx.tools.register(tool);

  /* ---- HTTP routes for the Client panel ---- */
  let routeNote = null;
  if (config.exposeHttp) {
    const webServer = svc(ctx, 'webServer');
    if (webServer?.register) {
      ctx.effect(() => {
        try {
          return webServer.register({
            kind: 'prefix',
            path: API_PREFIX,
            handler: async (req, res) => {
              try {
                if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'local access only' });
                const url = new URL(req.url ?? '/', 'http://localhost');
                const pathname = url.pathname.replace(/\/+$/, '');

                if (req.method === 'GET' && pathname === `${API_PREFIX}/state`) {
                  statePolls += 1;
                  lastPollOrigin = String(req.headers?.origin ?? req.headers?.host ?? '');
                  const session = url.searchParams.get('session') ?? '';
                  // A slot may not hand the component a session id; fall back to
                  // the most recently updated run so the live strip still works.
                  let list = session ? runsForSession(session) : [];
                  if (!list.length) {
                    list = [...runs.values()].sort((a, b) => (b.run.updatedAt ?? 0) - (a.run.updatedAt ?? 0));
                  }
                  const head = list.length ? list[0] : null;
                  return sendJson(res, 200, {
                    ok: true,
                    run: head ? uiSnapshot(head) : null,
                    runs: list.slice(0, 12).map(runSummary),
                  });
                }

                if (req.method === 'GET' && pathname === `${API_PREFIX}/history`) {
                  return sendJson(res, 200, { ok: true, runs: loadRunSummaries(process.cwd()) });
                }

                if (req.method === 'POST' && pathname === `${API_PREFIX}/action`) {
                  let body;
                  try {
                    body = await readJsonBody(req);
                  } catch (error) {
                    return sendJson(res, 400, { ok: false, error: String(error?.message ?? error) });
                  }
                  const record = runs.get(String(body?.runId ?? ''));
                  if (!record) return sendJson(res, 404, { ok: false, error: 'unknown run' });
                  const { run } = record;
                  const action = String(body?.action ?? '');
                  const note = String(body?.note ?? '');

              if (action === 'approve' || action === 'reject') {
                const result = action === 'approve' ? approveGate(run, note) : rejectGate(run, note, note);
                if (!result.ok) return sendJson(res, 409, { ok: false, error: result.error });
                await persist(record);
                void pump(record);
                return sendJson(res, 200, { ok: true, action, runId: run.id });
              }
              if (action === 'stop') {
                const result = stopRun(run, 'stopped from the panel');
                if (!result.ok) return sendJson(res, 409, { ok: false, error: result.error });
                record.controller.abort();
                await persist(record);
                return sendJson(res, 200, { ok: true, action, runId: run.id });
              }
              return sendJson(res, 400, { ok: false, error: `unknown action "${action}"` });
            }

            return sendJson(res, 404, { ok: false, error: 'not found' });
          } catch (error) {
            try {
              sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
            } catch {
              /* response may already be sent */
            }
          }
            },
          });
        } catch (error) {
          // A route left behind by an older generation must not block activation:
          // the tool half stays usable and the panel reports itself unavailable.
          routeNote = String(error?.message ?? error);
          return () => {};
        }
      });
    }
  }

  return () => {
    try {
      disposeTool?.();
    } catch {
      /* ignore */
    }
    for (const rec of runs.values()) {
      try {
        rec.controller.abort();
      } catch {
        /* ignore */
      }
    }
    void routeNote;
  };
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJsonBody(req, limit = 131072) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('request body too large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function isLoopback(req) {
  const host = String(req.headers?.host ?? '').toLowerCase();
  if (!host) return true;
  return (
    host.startsWith('127.0.0.1') ||
    host.startsWith('localhost') ||
    host.startsWith('[::1]') ||
    host.startsWith('::1')
  );
}
