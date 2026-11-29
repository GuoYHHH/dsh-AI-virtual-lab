import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const sandbox = { window: { __ModuleLoader__: { load(m) {
  m.factory(() => ({ createElement: (type, props, ...children) => ({ type, props, children }),
    useState: () => [false, () => {}], useEffect() {}, useMemo: f => f(), useRef: () => ({}) }));
} } } };
vm.runInNewContext(source.replace('const PR_GEO = prGeometry();',
  'const PR_GEO = prGeometry(); window.visual = { prGeometry, PrCore, prNodeStatus };'), sandbox);
const visual = sandbox.window.visual;
test('hand-drawn layout has a large left principal and a right review loop', () => {
  const { nodes, links } = visual.prGeometry();
  const by = Object.fromEntries(nodes.map(n => [n.id, n]));
  assert.ok(by.A.x < by.B.x && by.B.x < by.C.x && by.C.x < by.D.x);
  assert.ok(by.A.r > by.B.r * 2);
  assert.ok(by.X.y < by.C.y && by.D.y > by.C.y && by.R.y > by.D.y);
  assert.ok(links.some(l => l.from === 'D' && l.to === 'C'));
  assert.ok(links.some(l => l.from === 'D' && l.to === 'R'));
});
test('terminal failures mark the current role as error', () => {
  assert.equal(visual.prNodeStatus({ status: 'failed', phase: 'implement', events: [] }, 'C', 'coder'), 'error');
  assert.equal(visual.prNodeStatus({ status: 'error', phase: 'plan', events: [] }, 'B', 'planner'), 'error');
});
function animations(tree) {
  if (!tree || typeof tree !== 'object') return 0;
  if (Array.isArray(tree)) return tree.reduce((n, t) => n + animations(t), 0);
  return (tree.type === 'animateMotion' ? 1 : 0) + animations(tree.children);
}
test('particle transport stops at gates and terminal states', () => {
  for (const status of ['awaiting-gate', 'passed', 'failed', 'error', 'stopped']) {
    const tree = visual.PrCore({ run: { status, phase: 'implement', events: [] }, lang: 'zh', progress: 3, dense: true });
    assert.equal(animations(tree), 0, status);
  }
  assert.ok(animations(visual.PrCore({ run: { status: 'running', phase: 'implement', events: [] }, lang: 'zh', progress: 3, dense: true })) > 0);
});
test('reduced motion suppresses SVG transport even during execution', () => {
  sandbox.window.matchMedia = () => ({ matches: true });
  const tree = visual.PrCore({ run: { status: 'running', phase: 'implement', events: [] }, lang: 'zh', progress: 3, dense: true });
  assert.equal(animations(tree), 0);
  delete sandbox.window.matchMedia;
});
test('three review roles lie on one circular orbit', () => {
  const {nodes,links} = visual.prGeometry();
  for (const id of ['C','X','D']) {
    const n=nodes.find(n=>n.id===id);
    assert.ok(Math.abs(Math.hypot(n.x-950,n.y-285)-190)<.01);
  }
  for (const [from,to] of [['C','X'],['X','D'],['D','C']]) {
    assert.match(links.find(l=>l.from===from&&l.to===to).d,/A190 190/);
  }
});
test('Tutor transport fans out vertically using many distinct curved paths', () => {
  const beam=visual.prGeometry().links.find(l=>l.from==='A'&&l.to==='B');
  assert.ok(beam.fibers.length>=80);
  assert.equal(new Set(beam.fibers).size,beam.fibers.length);
  const startY=beam.fibers.map(p=>Number(p.split(' ')[1]));
  assert.ok(Math.max(...startY)-Math.min(...startY)>230);
});
function texts(tree) {
  if (typeof tree==='string') return tree;
  if (!tree || typeof tree!=='object') return '';
  return (Array.isArray(tree)?tree:tree.children||[]).map(texts).join(' ');
}
test('Tutor caption uses the chosen topic instead of the last activity log', () => {
  const tree=visual.PrCore({run:{status:'stopped',phase:'plan',direction:{title:'导师确定的测试课题'},events:[{actor:'principal',text:'不应显示的组建团队日志'}]},lang:'zh'});
  assert.ok(texts(tree).includes('导师确定的测试课题'));
  // The title tooltip can retain activity; the visible topic must exist independently.
  for(const name of ['Tutor','Plan','Coding','Critic','Examinant','Report']) assert.ok(texts(tree).includes(name),name);
});
