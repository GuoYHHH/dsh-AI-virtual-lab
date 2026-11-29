/**
 * Domain template loading and resolution.
 *
 * `domains.json` is the plugin's content asset: for every supported research
 * area it carries the scientist role library, toolchain, datasets, metrics,
 * review rubric and executable gates. This module loads it once and resolves
 * which domain a free-text research goal belongs to.
 */

import { readFileSync } from 'node:fs';

const DOMAINS_URL = new URL('./domains.json', import.meta.url);

let cache = null;

/** Load and memoise the domain library. Returns `{ version, domains }`. */
export function loadDomains() {
  if (cache) return cache;
  try {
    const raw = readFileSync(DOMAINS_URL, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.domains) || parsed.domains.length === 0) {
      throw new Error('domains.json 缺少 domains 数组');
    }
    cache = { version: parsed.version ?? 1, domains: parsed.domains };
  } catch (error) {
    // A broken content asset must not break the whole plugin: fall back to a
    // single generic domain so the workflow still runs.
    cache = {
      version: 0,
      domains: [
        {
          id: 'general-cs',
          label: { zh: '通用计算机科学', en: 'General computer science' },
          summary: { zh: '领域模板加载失败，退化为通用科研流程。', en: 'Domain templates failed to load; using the generic research flow.' },
          keywords: [],
          roles: [],
          toolchain: [],
          datasets: [],
          metrics: [],
          rubric: [],
          execGates: [],
          risks: [],
          loadError: String(error?.message ?? error),
        },
      ],
    };
  }
  return cache;
}

/**
 * Per-domain vocabulary that is too specific to live in the shared keyword
 * lists, or too generic to be a keyword (a keyword hit is worth more than an
 * alias hit, so broad words like "训练" must not be aliases).
 *
 * These exist so a goal such as "检验小批量训练时学习率预热能否稳定训练损失"
 * lands in deep learning rather than the generic CS fallback.
 */
const DOMAIN_ALIASES = {
  'deep-learning': [
    '学习率', '预热', 'warmup', '损失', 'loss', '梯度', 'gradient', '反向传播', 'backprop',
    '优化器', 'optimizer', 'adam', 'sgd', '批量', 'batch', 'epoch', '过拟合', 'overfit',
    '正则化', 'dropout', '神经网络', 'neural', 'transformer', '注意力', '微调', 'fine-tune',
    '蒸馏', 'distill', '量化', '剪枝', '正则', '初始化', '超参', 'hyperparameter', '缩放律',
  ],
  'computer-vision': [
    '图像', '视觉', '检测器', '目标检测', '实例分割', '语义分割', '像素', '标注框', 'bounding',
    'iou', 'map', '召回率', '精确率', '摄像头', '视频理解', '光流', '特征匹配', '数据增强',
    'rgb', 'yolo', 'resnet', '骨干网络',
  ],
  nlp: [
    '文本', '语言模型', '分词', '语料', '问答', '翻译', '摘要', '情感分析', '命名实体',
    '提示词', 'prompt', '上下文窗口', '检索增强', 'rag', '对齐', '指令微调', 'token',
    '困惑度', 'perplexity', 'bleu', 'rouge',
  ],
  'medical-ai': [
    '医学影像', '临床', '病灶', '患者', '诊断', '病理', '放射', 'ct', 'mri', 'x线', '超声',
    '分割掩码', '外部验证', '队列', '敏感度', '特异度', 'auc', 'dice', '合规', '脱敏',
  ],
  'autonomous-driving': [
    '自动驾驶', '车辆', '感知融合', '轨迹预测', '规划控制', '长尾场景', '仿真闭环', '标定',
    '激光雷达', 'lidar', '毫米波', '雷达', 'adas', 'odd', 'sotif', '功能安全', '接管率',
  ],
  robotics: [
    '机器人', '机械臂', '抓取', '操作', '具身', '仿真到实物', 'sim2real', '运动规划',
    '控制器', '伺服', '力控', '示教', '强化学习策略', '触觉', '本体感知',
  ],
  systems: [
    '尾延迟', 'p99', '吞吐', '并发', '分布式', '存储系统', '数据库', '操作系统', '调度',
    '文件系统', '缓存', '一致性', '共识', '编译器', '编译优化', '内存管理', 'gc',
    '性能剖析', 'profiling', '故障注入', '容错', '容器', '虚拟化', '网络协议',
  ],
  'general-cs': ['算法', '数据结构', '复杂度', '可计算性', '程序语言', '类型系统', '形式化验证'],
};

/** English vocabulary, kept separate so the Chinese table stays readable. */
const DOMAIN_ALIASES_EN = {
  'deep-learning': [
    'learning rate', 'warmup', 'warm-up', 'loss', 'gradient', 'backprop', 'optimizer',
    'adam', 'sgd', 'batch size', 'epoch', 'overfit', 'regularization', 'dropout',
    'neural network', 'transformer', 'attention', 'fine-tun', 'distill', 'pruning',
    'quantization', 'initialization', 'hyperparameter', 'scaling law',
  ],
  'computer-vision': [
    'image', 'vision', 'object detection', 'detector', 'segmentation', 'pixel',
    'bounding box', 'iou', 'recall', 'precision', 'camera', 'optical flow',
    'feature matching', 'data augmentation', 'yolo', 'resnet', 'backbone', 'video understanding',
  ],
  nlp: [
    'text', 'language model', 'tokeniz', 'corpus', 'question answering', 'translation',
    'summariz', 'sentiment', 'named entity', 'prompt', 'context window',
    'retrieval-augmented', 'instruction tuning', 'perplexity', 'bleu', 'rouge', 'alignment',
  ],
  'medical-ai': [
    'clinical', 'patient', 'lesion', 'diagnosis', 'pathology', 'radiolog', 'histopatholog',
    'external validation', 'cohort', 'sensitivity', 'specificity', 'medical imaging',
    'ct scan', 'mri', 'ultrasound', 'de-identif', 'regulatory', 'triage',
  ],
  'autonomous-driving': [
    'autonomous driving', 'self-driving', 'trajectory prediction', 'planning and control',
    'perception fusion', 'long-tail', 'closed-loop simulation', 'calibration', 'lidar',
    'radar', 'adas', 'operational design domain', 'sotif', 'functional safety',
    'disengagement', 'takeover',
  ],
  robotics: [
    'robot', 'manipulat', 'grasp', 'embodied', 'sim2real', 'sim-to-real', 'motion planning',
    'actuator', 'servo', 'force control', 'teleoperation', 'tactile', 'propriocept', 'policy learning',
  ],
  systems: [
    'tail latency', 'p99', 'p999', 'throughput', 'concurrency', 'distributed', 'storage system',
    'database', 'operating system', 'scheduler', 'file system', 'cache', 'consistency',
    'consensus', 'compiler', 'memory management', 'garbage collection', 'profiling',
    'fault injection', 'fault toleran', 'container', 'virtualization', 'network protocol',
  ],
  'general-cs': [
    'algorithm', 'data structure', 'complexity', 'decidability', 'programming language',
    'type system', 'formal verification',
  ],
};

/**
 * Term matching that respects word boundaries for Latin terms.
 *
 * Plain substring testing would match `rag` inside `storage` and `ct` inside
 * `detection`, silently mis-routing goals. CJK terms still use substring
 * matching because they have no word delimiters.
 */
function says(text, term) {
  const t = String(term ?? '').toLowerCase().trim();
  if (!t) return false;
  if (/^[a-z0-9][a-z0-9 ._/-]*$/.test(t)) {
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(text);
  }
  return text.includes(t);
}

/** Score one vocabulary list against the goal text, collecting what matched. */
function scoreList(text, terms, weightFor, matched) {
  let score = 0;
  for (const term of terms ?? []) {
    if (!says(text, term)) continue;
    score += weightFor(String(term));
    matched.push(term);
  }
  return score;
}

export function listDomains() {
  return loadDomains().domains.map((d) => ({
    id: d.id,
    label: d.label,
    summary: d.summary,
  }));
}

export function getDomain(id) {
  if (!id) return null;
  const { domains } = loadDomains();
  return domains.find((d) => d.id === id) ?? null;
}

/**
 * Score each domain against the goal text and return the best match.
 *
 * Three signal tiers, strongest first: an explicit id, a hit on the domain's
 * own keyword list, then a hit on the curated alias vocabulary. Alias hits are
 * worth less so a broad word can never outvote a real keyword.
 * Falls back to `general-cs`, then to the first domain in the library.
 */
export function resolveDomain(goalText, explicitId) {
  if (explicitId) {
    const explicit = getDomain(explicitId);
    if (explicit) return { domain: explicit, score: Infinity, matched: ['explicit'] };
  }
  const text = String(goalText ?? '').toLowerCase();
  const { domains } = loadDomains();
  let best = null;
  let bestScore = 0;
  let bestMatched = [];

  for (const domain of domains) {
    const matched = [];

    // Tier 1: the domain's own keyword list, written by the domain authors.
    let score = scoreList(text, domain.keywords, (k) => (k.length >= 4 ? 3 : 2), matched);

    // Tier 2: curated aliases, weighted below real keywords.
    score += scoreList(text, DOMAIN_ALIASES[domain.id], (a) => (a.length >= 3 ? 1.5 : 1), matched);
    score += scoreList(text, DOMAIN_ALIASES_EN[domain.id], (a) => (a.length >= 6 ? 1.5 : 1.2), matched);

    // Tier 3: the domain id itself appearing in the text is a strong signal.
    if (says(text, domain.id)) {
      score += 4;
      matched.push(domain.id);
    }

    if (score > bestScore) {
      bestScore = score;
      best = domain;
      bestMatched = matched;
    }
  }

  // A goal with no signal at all stays in the generic domain rather than
  // being silently attributed to whichever domain happens to be first.
  if (!best) return { domain: getDomain('general-cs') ?? domains[0], score: 0, matched: [] };
  return { domain: best, score: bestScore, matched: [...new Set(bestMatched)] };
}

/** Everything the prompts and rubric need for one domain. */
export function domainContext(domain) {
  if (!domain) return null;
  return {
    id: domain.id,
    label: domain.label,
    summary: domain.summary,
    roles: domain.roles ?? [],
    toolchain: domain.toolchain ?? [],
    datasets: domain.datasets ?? [],
    metrics: domain.metrics ?? [],
    rubric: domain.rubric ?? [],
    execGates: domain.execGates ?? [],
    baseline: domain.baseline,
    risks: domain.risks ?? [],
  };
}
