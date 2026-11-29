/**
 * Domain routing tests. The goal text is free-form Chinese or English, so the
 * resolver has to land on the right template without an explicit id.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { loadDomains, resolveDomain, listDomains, getDomain } from '../lib/domains.js';

test('the bundled domain library is complete and structurally sound', () => {
  const { version, domains } = loadDomains();
  assert.equal(version, 1);
  assert.equal(domains.length, 8);
  assert.deepEqual(
    domains.map((d) => d.id),
    ['general-cs', 'deep-learning', 'computer-vision', 'nlp', 'medical-ai', 'autonomous-driving', 'robotics', 'systems'],
  );
  for (const domain of domains) {
    assert.ok(domain.label?.zh && domain.label?.en, `${domain.id} needs a bilingual label`);
    assert.equal(domain.roles.length, 3, `${domain.id} should ship exactly 3 scientist roles`);
    assert.equal(domain.rubric.length, 5, `${domain.id} needs a 5-item rubric`);
    const sum = domain.rubric.reduce((s, i) => s + i.weight, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${domain.id} rubric weights sum to ${sum}, expected 1`);
    for (const item of domain.rubric) {
      assert.ok(item.id && item.label?.zh && item.label?.en, `${domain.id} rubric item ${item.id} needs labels`);
    }
    assert.ok(domain.execGates.length >= 1, `${domain.id} needs at least one exec gate`);
    for (const gate of domain.execGates) {
      assert.ok(gate.command && gate.command.length > 0, `${domain.id} gate ${gate.id} needs a command`);
    }
    assert.ok(domain.toolchain.length >= 3, `${domain.id} should list its toolchain`);
    assert.ok(domain.metrics.length >= 3, `${domain.id} should list metrics`);
  }
});

test('listDomains exposes id, label and summary only', () => {
  const list = listDomains();
  assert.equal(list.length, 8);
  for (const entry of list) {
    assert.deepEqual(Object.keys(entry).sort(), ['id', 'label', 'summary']);
  }
});

test('getDomain resolves by exact id and rejects unknown ids', () => {
  assert.equal(getDomain('medical-ai').id, 'medical-ai');
  assert.equal(getDomain('nope'), null);
  assert.equal(getDomain(undefined), null);
});

test('explicit domain id always wins over keyword matching', () => {
  const result = resolveDomain('降低分布式存储系统的尾延迟', 'medical-ai');
  assert.equal(result.domain.id, 'medical-ai');
  assert.deepEqual(result.matched, ['explicit']);
});

test('Chinese research goals route to the right template', () => {
  const cases = [
    ['检验小批量训练时学习率预热能否稳定训练损失', 'deep-learning'],
    ['提升低光照场景下的小目标检测夜间召回率', 'computer-vision'],
    ['降低长文本检索增强生成的困惑度', 'nlp'],
    ['用外部验证队列检验肺结节分割模型的敏感度', 'medical-ai'],
    ['降低自动驾驶长尾场景下的接管率', 'autonomous-driving'],
    ['提升机械臂抓取的仿真到实物迁移成功率', 'robotics'],
    ['降低分布式存储系统的尾延迟', 'systems'],
    ['证明某个排序算法的最坏情况复杂度上界', 'general-cs'],
  ];
  for (const [goal, expected] of cases) {
    const result = resolveDomain(goal);
    assert.equal(result.domain.id, expected, `"${goal}" routed to ${result.domain.id} (${result.matched.join(',')})`);
  }
});

test('English research goals route to the right template', () => {
  const cases = [
    ['reduce p99 tail latency in a distributed storage system', 'systems'],
    ['improve small-object recall for low-light detection', 'computer-vision'],
    ['learning rate warmup and training stability', 'deep-learning'],
    ['evaluate a segmentation model on an external validation cohort', 'medical-ai'],
  ];
  for (const [goal, expected] of cases) {
    const result = resolveDomain(goal);
    assert.equal(result.domain.id, expected, `"${goal}" routed to ${result.domain.id} (${result.matched.join(',')})`);
  }
});

test('a goal with no recognisable signal falls back to general-cs', () => {
  const result = resolveDomain('做一些有用的东西');
  assert.equal(result.domain.id, 'general-cs');
});

test('an empty goal still yields a usable domain', () => {
  const result = resolveDomain('');
  assert.ok(result.domain);
  assert.equal(result.domain.id, 'general-cs');
});
