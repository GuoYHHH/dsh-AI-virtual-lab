window.__ModuleLoader__.load({
  id: 'dsh-plugin-virtual-lab',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useMemo, useRef, useCallback } = React;

    /* ---------------------------------------------------------------- */
    /* i18n                                                              */
    /* ---------------------------------------------------------------- */

    const DICT = {
      zh: {
        title: '虚拟 AI 研究所',
        goal: '研究目标',
        expand: '展开 HUD',
        close: '关闭',
        approve: '确认并继续',
        reject: '驳回并重做',
        stop: '终止运行',
        notePlaceholder: '给研究所的修改意见（可选）',
        iteration: '轮次',
        score: '加权评分',
        noRun: '暂无运行。让 agent 调用 virtual_lab 工具启动一个研究项目。',
        gateAwaitTitle: '需要你的确认',
        gateAwaitHint: '这是阶段闸门：确认后研究所继续；驳回会带着你的修改意见重做这一步。',
      },
      en: {
        title: 'Virtual AI research institute',
        goal: 'Research goal',
        expand: 'Open HUD',
        close: 'Close',
        approve: 'Approve and continue',
        reject: 'Reject and redo',
        stop: 'Stop run',
        notePlaceholder: 'Corrections for the institute (optional)',
        iteration: 'Iteration',
        score: 'Weighted score',
        noRun: 'No run yet. Ask the agent to start a research project with the virtual_lab tool.',
        gateAwaitTitle: 'Your confirmation is needed',
        gateAwaitHint: 'This is a phase gate: approve and the institute continues; reject and it redoes the step with your corrections.',
      },
    };

    function detectLang() {
      try {
        const raw = document.documentElement.getAttribute('lang') || navigator.language || 'en';
        return String(raw).toLowerCase().startsWith('zh') ? 'zh' : 'en';
      } catch {
        return 'en';
      }
    }

    function t(lang, key) {
      return (DICT[lang] ?? DICT.en)[key] ?? key;
    }

    function pickLocalized(value, lang) {
      if (value == null) return '';
      if (typeof value === 'string') return value;
      return value[lang] ?? value.zh ?? value.en ?? '';
    }

    /* ---------------------------------------------------------------- */
    /* styles                                                            */
    /* ---------------------------------------------------------------- */

    const CSS = `
.vl-root { font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-primary); }
.vl-root * { box-sizing: border-box; }
.vl-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10.5px; }

/* ================= NEXUS tokens ================= */
.vl-nx {
  --nx-cyan: #5ff3d8;
  --nx-magenta: #ff5fbf;
  --nx-amber: #ffc46b;
  --nx-violet: #8f7dff;
  --nx-line: rgba(95, 243, 216, .22);
  --nx-line-soft: rgba(95, 243, 216, .10);
  --nx-ink: #cfe9e4;
  --nx-ink-dim: #6d8d88;
  font-family: ui-monospace, SFMono-Regular, "Cascadia Mono", Menlo, Consolas, monospace;
  color: var(--nx-ink);
}
.vl-nx-spacer { flex: 1 1 auto; }
.vl-nx-dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; }
.vl-nx-dot-live { animation: vl-nx-pulse 1.4s ease-in-out infinite; }
@keyframes vl-nx-pulse {
  0%,100% { box-shadow: 0 0 0 0 rgba(95,243,216,.55); opacity: 1; }
  50% { box-shadow: 0 0 0 4px rgba(95,243,216,0); opacity: .6; }
}
.vl-nx-tag {
  font-size: 10px; letter-spacing: .12em; padding: 2px 8px;
  border: 1px solid var(--nx-line); border-radius: 999px;
  color: var(--nx-cyan); background: rgba(95,243,216,.06); white-space: nowrap;
}
.vl-nx-btn {
  font: inherit; font-size: 11px; letter-spacing: .08em;
  padding: 4px 10px; border-radius: 6px; cursor: pointer;
  border: 1px solid var(--nx-line);
  background: rgba(95,243,216,.06); color: #d9fff6; white-space: nowrap;
}
.vl-nx-btn:hover { background: rgba(95,243,216,.14); }
.vl-nx-btn:disabled { opacity: .45; cursor: not-allowed; }
.vl-nx-btn-hot { border-color: var(--nx-magenta); color: #ffd6ef; background: rgba(255,95,191,.10); }
.vl-nx-btn-hot:hover { background: rgba(255,95,191,.2); }
.vl-nx-empty { font-size: 11.5px; color: var(--nx-ink-dim); }
.vl-nx-input {
  width: 100%; font: inherit; font-size: 11.5px; padding: 6px 8px;
  border-radius: 6px; resize: vertical; min-height: 46px;
  border: 1px solid var(--nx-line); background: rgba(0,0,0,.35); color: var(--nx-ink);
}
.vl-nx-notice {
  border: 1px solid var(--nx-amber);
  background: rgba(255,196,107,.08);
  border-radius: 9px; padding: 9px 12px;
  display: flex; flex-direction: column; gap: 7px;
  font-size: 12px;
}
.vl-nx-state { font-size: 9.5px; letter-spacing: .1em; padding: 1px 5px; border-radius: 4px; white-space: nowrap; }
.vl-nx-state-live { color: #041014; background: var(--nx-cyan); }
.vl-nx-state-done { color: var(--nx-cyan); border: 1px solid var(--nx-line); }
.vl-nx-state-idle { color: var(--nx-ink-dim); border: 1px solid rgba(109,141,136,.3); }
.vl-nx-line { display: grid; grid-template-columns: 62px 1fr; gap: 7px; font-size: 11px; line-height: 1.5; padding: 2px 0 2px 7px; border-left: 2px solid transparent; }
.vl-nx-line-live { border-left-color: var(--nx-cyan); background: linear-gradient(90deg, rgba(95,243,216,.07), transparent 60%); }
.vl-nx-line-who { color: var(--nx-cyan); font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vl-nx-line-text { color: var(--nx-ink); word-break: break-word; }
.vl-nx-line-gate .vl-nx-line-text { color: var(--nx-amber); }
.vl-nx-line-error .vl-nx-line-text { color: #ff8fa3; }

/* ================= overlay + frame ================= */
.vl-nx-overlay {
  position: fixed; inset: 0; z-index: 2147483000;
  background: radial-gradient(120% 90% at 50% 0%, #0b1a24 0%, #060d14 55%, #04080d 100%);
  display: flex; align-items: stretch; justify-content: center;
  padding: 18px; pointer-events: auto;
}
.vl-nx-overlay::before {
  content: ''; position: absolute; inset: 0; pointer-events: none;
  background-image:
    linear-gradient(var(--nx-line-soft) 1px, transparent 1px),
    linear-gradient(90deg, var(--nx-line-soft) 1px, transparent 1px);
  background-size: 44px 44px, 44px 44px;
  -webkit-mask-image: radial-gradient(120% 80% at 50% 30%, #000 20%, transparent 78%);
  mask-image: radial-gradient(120% 80% at 50% 30%, #000 20%, transparent 78%);
}
.vl-nx-overlay::after {
  content: ''; position: absolute; inset: 0; pointer-events: none;
  background: repeating-linear-gradient(0deg, rgba(95,243,216,.045) 0 1px, transparent 1px 3px);
  animation: vl-nx-scan 7s linear infinite;
}
@keyframes vl-nx-scan { from { background-position-y: 0; } to { background-position-y: 120px; } }
.vl-nx-frame {
  position: relative; z-index: 1;
  width: min(1280px, 100%); height: 100%;
  display: flex; flex-direction: column;
  border: 1px solid var(--nx-line);
  border-radius: 12px;
  background: rgba(6, 16, 22, .84);
  box-shadow: 0 0 0 1px rgba(95,243,216,.06), 0 30px 80px rgba(0,0,0,.6), inset 0 0 80px rgba(95,243,216,.045);
  overflow: hidden;
}
.vl-nx-frame::before, .vl-nx-frame::after {
  content: ''; position: absolute; width: 20px; height: 20px; pointer-events: none;
  border: 2px solid var(--nx-cyan); opacity: .6;
}
.vl-nx-frame::before { top: 7px; left: 7px; border-right: 0; border-bottom: 0; }
.vl-nx-frame::after { bottom: 7px; right: 7px; border-left: 0; border-top: 0; }

/* ================= HUD layout ================= */
.vl-hud { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
.vl-hud-top {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 14px; border-bottom: 1px solid var(--nx-line-soft);
}
.vl-hud-brand { display: flex; flex-direction: column; line-height: 1.15; }
.vl-hud-brand b { font-size: 15px; letter-spacing: .28em; color: #eafffb; font-weight: 600; text-shadow: 0 0 12px rgba(95,243,216,.45); }
.vl-hud-brand span { font-size: 8.5px; letter-spacing: .3em; color: var(--nx-ink-dim); }
.vl-hud-conn { font-size: 9.5px; letter-spacing: .1em; color: var(--nx-ink-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 240px; }
.vl-hud-tabs { display: flex; gap: 5px; }
.vl-hud-tab {
  font-size: 9.5px; letter-spacing: .1em; padding: 2px 7px; border-radius: 3px;
  border: 1px solid var(--nx-line-soft); color: var(--nx-ink-dim); white-space: nowrap;
}
.vl-hud-tab-on { color: #eafffb; border-color: var(--nx-line); background: rgba(95,243,216,.10); }

.vl-hud-stage { display: flex; flex: 1 1 auto; min-height: 0; }
.vl-hud-left { flex: 0 0 340px; padding: 10px 8px 8px 12px; display: flex; flex-direction: column; gap: 5px; border-right: 1px solid var(--nx-line-soft); min-height: 0; }
.vl-hud-cap { font-size: 8.5px; letter-spacing: .2em; color: var(--nx-ink-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vl-hud-cap b { color: #cfeee8; letter-spacing: .04em; font-weight: 500; font-size: 10.5px; }
.vl-hud-orb { position: relative; flex: 1 1 auto; min-height: 200px; }
.vl-hud-orb svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.vl-hud-orb-spin { transform-origin: 50% 50%; animation: vl-hud-rot 26s linear infinite; }
.vl-hud-orb-spin-rev { transform-origin: 50% 50%; animation: vl-hud-rot 40s linear infinite reverse; }
@keyframes vl-hud-rot { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.vl-hud-core { position: absolute; left: 50%; top: 50%; transform: translate(-50%,-50%); text-align: center; pointer-events: none; }
.vl-hud-core b { display: block; font-size: 26px; letter-spacing: .12em; color: #eafffb; text-shadow: 0 0 16px rgba(95,243,216,.6); }
.vl-hud-core span { display: block; font-size: 8.5px; letter-spacing: .22em; color: var(--nx-ink-dim); margin-top: 2px; }

.vl-hud-band-wrap { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; justify-content: center; padding: 8px 12px; border-right: 1px solid var(--nx-line-soft); position: relative; overflow: hidden; }
.vl-hud-band {
  position: absolute; inset: 8px 12px;
  background:
    repeating-linear-gradient(90deg, rgba(234,255,251,.9) 0 1px, transparent 1px 3px),
    repeating-linear-gradient(90deg, rgba(234,255,251,.35) 0 1px, transparent 1px 7px);
  -webkit-mask-image: radial-gradient(60% 50% at 50% 50%, #000 0%, transparent 100%);
  mask-image: radial-gradient(60% 50% at 50% 50%, #000 0%, transparent 100%);
  opacity: .45;
  animation: vl-hud-drift 9s linear infinite;
}
@keyframes vl-hud-drift { from { background-position-x: 0, 0; } to { background-position-x: 300px, -180px; } }
.vl-hud-band-meta { position: relative; z-index: 1; display: flex; justify-content: space-between; font-size: 8.5px; letter-spacing: .12em; color: var(--nx-ink-dim); }
.vl-hud-band-mid { position: relative; z-index: 1; font-size: 12px; color: #d9fff6; text-align: center; letter-spacing: .1em; margin: 8px 0; }

.vl-hud-rail { flex: 0 0 176px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; border-left: 1px solid var(--nx-line-soft); overflow-y: auto; }
.vl-hud-rail-row { display: flex; flex-direction: column; gap: 2px; }
.vl-hud-rail-top { display: flex; justify-content: space-between; align-items: baseline; font-size: 9px; letter-spacing: .06em; color: var(--nx-ink-dim); gap: 6px; }
.vl-hud-rail-top span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vl-hud-rail-num { font-size: 15px; color: #eafffb; }
.vl-hud-hair { height: 1px; background: var(--nx-line-soft); position: relative; }
.vl-hud-hair i { position: absolute; left: 0; top: 0; height: 1px; background: var(--nx-cyan); }

.vl-hud-grid {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px;
  border-top: 1px solid var(--nx-line-soft);
  background: var(--nx-line-soft);
  max-height: 42%; overflow-y: auto; flex: 0 0 auto;
}
.vl-hud-cell { background: rgba(6,14,20,.92); padding: 7px 10px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.vl-hud-cell-head { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; font-size: 8.5px; letter-spacing: .1em; color: var(--nx-ink-dim); }
.vl-hud-cell-head b { color: #cfeee8; letter-spacing: .04em; font-weight: 500; font-size: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vl-hud-cell-text { font-size: 11px; line-height: 1.5; color: var(--nx-ink); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.vl-hud-spark { display: flex; align-items: flex-end; gap: 1px; height: 14px; }
.vl-hud-spark i { flex: 1 1 auto; background: var(--nx-cyan); opacity: .5; min-height: 1px; }
.vl-hud-spark i.hot { opacity: 1; background: #eafffb; }
.vl-hud-log { font-size: 10px; line-height: 1.6; color: var(--nx-ink-dim); overflow: hidden; }
.vl-hud-log b { color: var(--nx-cyan); font-weight: 500; }
.vl-hud-foot {
  display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 5px 14px; border-top: 1px solid var(--nx-line-soft);
  font-size: 8.5px; letter-spacing: .12em; color: var(--nx-ink-dim);
}

/* ================= inline card ================= */
.vl-card { border: 1px solid var(--nx-line); border-radius: 12px; overflow: hidden;
  background: linear-gradient(180deg, rgba(6,16,22,.92), rgba(4,10,15,.96));
  box-shadow: 0 0 0 1px rgba(95,243,216,.05), 0 12px 34px rgba(0,0,0,.45); }
.vl-card-head { display: flex; align-items: center; gap: 9px; padding: 9px 12px; border-bottom: 1px solid var(--nx-line-soft); background: linear-gradient(180deg, rgba(95,243,216,.08), transparent); }
.vl-card-body { display: flex; font-size: 11.5px; }
.vl-card-col { padding: 8px 12px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.vl-card-col-status { flex: 0 0 250px; border-right: 1px solid var(--nx-line-soft); }
.vl-card-col-feed { flex: 1 1 auto; }
.vl-sect { font-size: 9px; letter-spacing: .2em; color: var(--nx-ink-dim); border-bottom: 1px dashed var(--nx-line-soft); padding-bottom: 3px; }
.vl-agent-row { display: flex; align-items: center; gap: 6px; font-size: 11px; }
.vl-agent-name { flex: 1 1 auto; color: #dff6f1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ================= right-sidebar pane (in-flow, narrow) ================= */
.vl-pane {
  display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 14px; font-size: 11.5px;
  box-sizing: border-box; width: 100%; max-width: 360px; min-width: 0; overflow-x: hidden;
  align-items: stretch;
}
.vl-pane *, .vl-pane *::before, .vl-pane *::after { box-sizing: border-box; }
.vl-pane div, .vl-pane span { min-width: 0; }
.vl-pane-head { display: flex; align-items: center; gap: 7px; }
.vl-pane-head b { font-size: 13px; letter-spacing: .26em; color: #eafffb; text-shadow: 0 0 10px rgba(95,243,216,.45); }
.vl-pane-sub { font-size: 9px; letter-spacing: .14em; color: var(--nx-ink-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vl-pane-orb { position: relative; width: 100%; height: 190px; min-height: 190px; margin: 4px 0; flex: 0 0 auto; }
.vl-pane-ring { position: absolute; left: 50%; top: 50%; border-radius: 50%; transform: translate(-50%, -50%); }
.vl-pane-ring-1 { width: 182px; height: 182px; border: 1px dashed rgba(95,243,216,.26); }
.vl-pane-ring-2 { width: 148px; height: 148px; border: 1px solid rgba(95,243,216,.16); }
.vl-pane-ring-3 { width: 106px; height: 106px; border: 1px solid rgba(95,243,216,.10); }
.vl-pane-arc {
  position: absolute; left: 50%; top: 50%; border-radius: 50%;
  transform: translate(-50%, -50%);
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px));
  mask: radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px));
}
.vl-pane-arc-a {
  width: 164px; height: 164px;
  background: conic-gradient(from 0deg, transparent 0deg 290deg, rgba(95,243,216,.9) 336deg, transparent 360deg);
  animation: vl-hud-rot 15s linear infinite;
}
.vl-pane-arc-b {
  width: 124px; height: 124px;
  background: conic-gradient(from 140deg, transparent 0deg 250deg, rgba(143,125,255,.85) 320deg, transparent 360deg);
  animation: vl-hud-rot 24s linear infinite reverse;
}
.vl-pane-node {
  position: absolute; width: 7px; height: 7px; border-radius: 50%;
  transform: translate(-50%, -50%);
  box-shadow: 0 0 8px currentColor;
}
.vl-pane-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.vl-pane-actions .vl-nx-btn { flex: 1 1 auto; text-align: center; }
.vl-pane-rail { display: flex; flex-direction: column; gap: 5px; }
.vl-pane-rail-row { display: flex; flex-direction: column; gap: 2px; }
.vl-pane-rail-top { display: flex; justify-content: space-between; align-items: baseline; font-size: 9.5px; letter-spacing: .04em; color: var(--nx-ink-dim); gap: 8px; }
.vl-pane-rail-top span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.vl-pane-rail-top span:last-child { flex: 0 0 auto; color: var(--nx-cyan); white-space: nowrap; }
.vl-pane-score { display: flex; justify-content: space-between; align-items: baseline; font-size: 9.5px; color: var(--nx-ink-dim); gap: 8px; }
.vl-pane-score b { color: #eafffb; font-weight: 500; font-size: 12px; }
.vl-pane-agent { border: 1px solid var(--nx-line-soft); border-radius: 7px; padding: 6px 8px; display: flex; flex-direction: column; gap: 3px; background: rgba(255,255,255,.012); }
.vl-pane-agent-live { border-color: var(--nx-line); background: linear-gradient(90deg, rgba(95,243,216,.09), rgba(95,243,216,.01)); }
.vl-pane-agent-head { display: flex; align-items: center; gap: 6px; }
.vl-pane-agent-name { flex: 1 1 auto; font-size: 11px; color: #dff6f1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vl-pane-agent-text { font-size: 10.5px; line-height: 1.55; color: var(--nx-ink); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.vl-pane-log { font-size: 10px; line-height: 1.65; color: var(--nx-ink-dim); }
.vl-pane-log b { color: var(--nx-cyan); font-weight: 500; }
.vl-pane-foot { font-size: 8.5px; letter-spacing: .12em; color: var(--nx-ink-dim); display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; border-top: 1px solid var(--nx-line-soft); padding-top: 6px; }

/* ============ NEXUS horizontal band (event horizon) ============ */
.vl-band {
  position: relative;
  width: 100%;
  overflow: hidden;
  border-top: 1px solid rgba(95, 243, 216, .16);
  border-bottom: 1px solid rgba(95, 243, 216, .16);
  background: radial-gradient(140% 120% at 50% 50%, rgba(95, 243, 216, .07), rgba(4, 10, 15, 0) 72%);
  -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 10%, #000 90%, transparent 100%);
  mask-image: linear-gradient(90deg, transparent 0, #000 10%, #000 90%, transparent 100%);
}
.vl-band-layer {
  position: absolute;
  left: 0;
  right: 0;
  background-repeat: repeat-x;
  pointer-events: none;
}
/* fine fast streaks */
.vl-band-a {
  top: 0;
  bottom: 0;
  background-image: repeating-linear-gradient(
    90deg,
    rgba(234, 255, 251, .95) 0px,
    rgba(234, 255, 251, .95) 1px,
    rgba(234, 255, 251, 0) 1px,
    rgba(234, 255, 251, 0) 4px
  );
  background-size: 200px 100%;
  opacity: .42;
  animation: vl-band-run-a 3.4s linear infinite;
}
/* coarse slow streaks */
.vl-band-b {
  top: 12%;
  bottom: 12%;
  background-image: repeating-linear-gradient(
    90deg,
    rgba(234, 255, 251, .75) 0px,
    rgba(234, 255, 251, .75) 2px,
    rgba(234, 255, 251, 0) 2px,
    rgba(234, 255, 251, 0) 13px
  );
  background-size: 320px 100%;
  opacity: .26;
  animation: vl-band-run-b 6.5s linear infinite reverse;
}
/* sparse long smears */
.vl-band-c {
  top: 22%;
  bottom: 22%;
  background-image: repeating-linear-gradient(
    90deg,
    rgba(143, 125, 255, .8) 0px,
    rgba(143, 125, 255, .8) 26px,
    rgba(143, 125, 255, 0) 26px,
    rgba(143, 125, 255, 0) 88px
  );
  background-size: 520px 100%;
  opacity: .18;
  animation: vl-band-run-c 11s linear infinite;
}
@keyframes vl-band-run-a { from { background-position-x: 0; } to { background-position-x: -200px; } }
@keyframes vl-band-run-b { from { background-position-x: 0; } to { background-position-x: -320px; } }
@keyframes vl-band-run-c { from { background-position-x: 0; } to { background-position-x: -520px; } }
/* bright horizon line */
.vl-band-horizon {
  position: absolute;
  left: 6%;
  right: 6%;
  top: 50%;
  height: 1px;
  margin-top: -.5px;
  background: linear-gradient(90deg, rgba(95,243,216,0), rgba(95,243,216,.9), rgba(95,243,216,0));
  box-shadow: 0 0 12px rgba(95, 243, 216, .55);
  pointer-events: none;
}
/* travelling highlight sweep */
.vl-band-sweep {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 42%;
  background: linear-gradient(90deg, rgba(234,255,251,0), rgba(234,255,251,.18), rgba(234,255,251,0));
  animation: vl-band-sweep 5.5s ease-in-out infinite;
  pointer-events: none;
}
@keyframes vl-band-sweep {
  0% { transform: translateX(-120%); opacity: 0; }
  18% { opacity: 1; }
  70% { opacity: .9; }
  100% { transform: translateX(340%); opacity: 0; }
}
/* vertical density ticks */
.vl-band-ticks {
  position: absolute;
  inset: 0;
  background-image: repeating-linear-gradient(
    90deg,
    rgba(95, 243, 216, .18) 0px,
    rgba(95, 243, 216, .18) 1px,
    rgba(95, 243, 216, 0) 1px,
    rgba(95, 243, 216, 0) 24px
  );
  -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 42%, #000 58%, transparent 100%);
  mask-image: linear-gradient(180deg, transparent 0, #000 42%, #000 58%, transparent 100%);
  pointer-events: none;
}
.vl-band-meta {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  font-size: 8px;
  letter-spacing: .18em;
  color: #6d8d88;
}
.vl-band-mid {
  position: relative;
  z-index: 2;
  text-align: center;
  font-size: 11px;
  letter-spacing: .14em;
  color: #d9fff6;
  text-shadow: 0 0 10px rgba(95, 243, 216, .45);
  padding-bottom: 4px;
}

/* ================================================================ */
/* PRECISION INSTRUMENT CONSOLE                                      */
/* near-black ground, silver/cool-white graphics, hairline strokes,   */
/* low-saturation cyan + pink used sparingly for live state.          */
/* ================================================================ */
.pr {
  --pr-bg: #05060a;
  --pr-panel: #06070b;
  --pr-line: rgba(200, 210, 226, .10);
  --pr-line-2: rgba(200, 210, 226, .20);
  --pr-ink: #c2c8d1;
  --pr-dim: #666d77;
  --pr-faint: #3c414a;
  --pr-bright: #eef2f7;
  --pr-cyan: #7fd8cf;
  --pr-pink: #dfa6b4;
  --pr-warm: #c1996a;
  font-family: ui-sans-serif, "Segoe UI", system-ui, "Helvetica Neue", sans-serif;
  color: var(--pr-ink);
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
}
.pr * { box-sizing: border-box; }
.pr-mono { font-family: ui-monospace, "SFMono-Regular", "Cascadia Mono", Consolas, monospace; }
.pr-overlay {
  position: fixed; inset: 0; z-index: 2147483000;
  background: #05060a;
  display: flex; align-items: center; justify-content: center;
  padding: 20px;
}
.pr-frame {
  position: relative;
  width: min(1460px, 100%); height: 100%;
  display: flex; flex-direction: column;
  background: var(--pr-panel);
  border: 1px solid var(--pr-line);
  border-radius: 2px;
  overflow: hidden;
}

/* header */
.pr-head {
  display: flex; align-items: center; gap: 14px;
  height: 42px; padding: 0 16px;
  border-bottom: 1px solid var(--pr-line);
  flex: 0 0 auto;
}
.pr-mark { display: flex; align-items: center; gap: 8px; }
.pr-mark b { font-size: 11px; letter-spacing: .26em; font-weight: 500; color: var(--pr-bright); }
.pr-mark span { font-size: 8.5px; letter-spacing: .22em; color: var(--pr-faint); }
.pr-head-meta { display: flex; align-items: center; gap: 14px; font-size: 9.5px; letter-spacing: .1em; color: var(--pr-dim); }
.pr-head-meta i { font-style: normal; color: var(--pr-ink); }
.pr-actions { display: flex; align-items: center; gap: 6px; }
.pr-btn {
  font: inherit; font-size: 10px; letter-spacing: .08em;
  padding: 4px 10px; cursor: pointer;
  background: transparent; color: var(--pr-ink);
  border: 1px solid var(--pr-line-2); border-radius: 2px;
  transition: background .15s ease, border-color .15s ease;
}
.pr-btn:hover { background: rgba(200,210,226,.06); border-color: var(--pr-line-2); }
.pr-btn:disabled { opacity: .35; cursor: not-allowed; }
.pr-btn-live { border-color: rgba(127,216,207,.42); color: var(--pr-cyan); }
.pr-btn-warn { border-color: rgba(193,153,106,.45); color: var(--pr-warm); }

/* body */
.pr-body { display: flex; flex: 1 1 auto; min-height: 0; }
.pr-col { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
.pr-left { flex: 0 0 236px; border-right: 1px solid var(--pr-line); }
.pr-right { flex: 0 0 268px; border-left: 1px solid var(--pr-line); }
.pr-center { flex: 1 1 auto; min-width: 0; position: relative; }

.pr-block { padding: 11px 14px; border-bottom: 1px solid var(--pr-line); display: flex; flex-direction: column; gap: 7px; }
.pr-block:last-child { border-bottom: 0; }
.pr-cap { font-size: 8px; letter-spacing: .22em; color: var(--pr-faint); text-transform: uppercase; }
.pr-kv { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 10.5px; }
.pr-kv span { color: var(--pr-dim); letter-spacing: .06em; }
.pr-kv b { color: var(--pr-bright); font-weight: 500; }
.pr-kv b.pr-mono { font-size: 11.5px; }
.pr-hero { font-size: 20px; letter-spacing: .04em; color: var(--pr-bright); font-weight: 300; line-height: 1.1; }
.pr-sub { font-size: 9px; letter-spacing: .14em; color: var(--pr-faint); }

/* micro bar chart */
.pr-bars { display: flex; align-items: flex-end; gap: 2px; height: 30px; }
.pr-bars i { flex: 1 1 auto; min-height: 1px; background: var(--pr-faint); }
.pr-bars i.on { background: var(--pr-ink); }
.pr-bars i.hot { background: var(--pr-cyan); }

/* node list */
.pr-nodes { display: flex; flex-direction: column; gap: 0; }
.pr-node-row {
  display: flex; align-items: center; gap: 8px;
  padding: 5px 14px; font-size: 10px;
  border-left: 1px solid transparent;
}
.pr-node-row.on { border-left-color: var(--pr-cyan); background: rgba(127,216,207,.045); }
.pr-node-dot { width: 5px; height: 5px; border-radius: 50%; flex: 0 0 auto; background: var(--pr-faint); }
.pr-node-dot.run { background: var(--pr-cyan); box-shadow: 0 0 0 2px rgba(127,216,207,.14); }
.pr-node-dot.done { background: var(--pr-ink); }
.pr-node-dot.err { background: var(--pr-warm); }
.pr-node-name { flex: 1 1 auto; color: var(--pr-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pr-node-row.on .pr-node-name { color: var(--pr-bright); }
.pr-node-state { font-size: 8.5px; letter-spacing: .12em; color: var(--pr-faint); flex: 0 0 auto; }

/* log */
.pr-log { display: flex; flex-direction: column; gap: 3px; font-size: 9.5px; line-height: 1.55; overflow: hidden; }
.pr-log div { color: var(--pr-dim); display: flex; gap: 6px; }
.pr-log b { color: var(--pr-ink); font-weight: 500; flex: 0 0 auto; font-size: 8.5px; letter-spacing: .1em; padding-top: 1px; }
.pr-log .gate { color: var(--pr-warm); }
.pr-log .err { color: var(--pr-pink); }

/* centre stage */
.pr-stage { position: absolute; inset: 0; overflow: hidden; }
.pr-stage svg { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); height: 96%; width: auto; }
.pr-center-meta {
  position: absolute; left: 18px; top: 14px;
  display: flex; flex-direction: column; gap: 3px; pointer-events: none;
}
.pr-center-meta b { font-size: 10px; letter-spacing: .2em; color: var(--pr-ink); font-weight: 500; }
.pr-center-meta span { font-size: 8.5px; letter-spacing: .18em; color: var(--pr-faint); }
.pr-center-corner {
  position: absolute; right: 18px; top: 14px; text-align: right;
  display: flex; flex-direction: column; gap: 3px; pointer-events: none;
}
.pr-center-corner span { font-size: 8.5px; letter-spacing: .18em; color: var(--pr-faint); }
.pr-center-corner b { font-size: 10px; letter-spacing: .1em; color: var(--pr-ink); font-weight: 500; }

/* SVG piece styling (kept thin and quiet) */
.pr-ring { fill: none; stroke: #c2c8d1; }
.pr-tick { stroke: #c2c8d1; }
.pr-link { fill: none; stroke: #c2c8d1; }
.pr-spin-a { transform-origin: 280px 280px; animation: pr-rot 96s linear infinite; }
.pr-spin-b { transform-origin: 280px 280px; animation: pr-rot 148s linear infinite reverse; }
.pr-spin-c { transform-origin: 280px 280px; animation: pr-rot 62s linear infinite; }
@keyframes pr-rot { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.pr-pulse { animation: pr-pulse 2.8s ease-in-out infinite; }
@keyframes pr-pulse { 0%,100% { opacity: .95; } 50% { opacity: .45; } }
.pr-ripple { transform-origin: center; animation: pr-ripple 3.2s ease-out infinite; }
@keyframes pr-ripple {
  0% { transform: scale(.35); opacity: .55; }
  55% { transform: scale(1); opacity: 0; }
  100% { transform: scale(1); opacity: 0; }
}

/* footer ticker */
.pr-foot {
  height: 28px; flex: 0 0 auto;
  display: flex; align-items: center; gap: 16px;
  padding: 0 16px;
  border-top: 1px solid var(--pr-line);
  font-size: 9px; letter-spacing: .1em; color: var(--pr-faint);
  overflow: hidden; white-space: nowrap;
}
.pr-foot b { color: var(--pr-dim); font-weight: 500; }

/* compact pane (right sidebar) restyled to the same language */
.pr-pane { display: flex; flex-direction: column; width: 100%; max-width: 360px; min-width: 0; overflow-x: hidden; }
.pr-pane .pr-block { padding: 10px 12px; }
.pr-pane-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 6px; }
.pr-pane-head b { font-size: 10px; letter-spacing: .24em; color: var(--pr-bright); font-weight: 500; }
.pr-pane-stage { position: relative; width: 100%; height: 224px; flex: 0 0 auto; overflow: hidden; }
.pr-pane-stage svg { position: absolute; inset: 0; width: 100%; height: 100%; }

/* responsive: keep the core visible on narrower windows */
@media (max-width: 1290px) {
  .pr-left { flex: 0 0 208px; }
  .pr-right { flex: 0 0 228px; }
  .pr-head-meta { gap: 10px; font-size: 9px; }
}
@media (max-width: 1080px) {
  .pr-right { display: none; }
  .pr-left { flex: 0 0 196px; }
  .pr-head-meta span:nth-child(4) { display: none; }
}

@media (prefers-reduced-motion: reduce) {
  .pr-spin-a, .pr-spin-b, .pr-spin-c, .pr-pulse, .pr-ripple { animation: none !important; }
}

/* NEXUS observation field — horizontal choreography */
.pr { --pr-bg:#030607; --pr-panel:#040809; --pr-dim:#87959d; --pr-faint:#60717b; }
.pr-overlay { background:#030607; padding:40px 12px 12px; }
.pr-frame { width:100%; border-color:rgba(181,201,210,.15); border-radius:0; }
.pr-head { height:54px; }
.pr-mark b { font-family:Georgia,serif; font-size:17px; letter-spacing:.19em; }
.pr-left { flex-basis:176px; background:#060a0c; }
.pr-right { flex-basis:224px; background:#060a0c; }
.pr-center { background:#030607; }
.pr-stage { inset:58px 0 12px; display:flex; align-items:center; }
.pr-stage svg { position:static; transform:none; width:100%; height:100%; }
.pr-center-meta,.pr-center-corner { z-index:1; }
.pr-orbit { animation:pr-rot 96s linear infinite; }
.pr-btn:focus-visible { outline:1px solid #a6c9c6; outline-offset:3px; }
.pr-console-outputs { max-height:42%; overflow:auto; flex:0 1 auto; border-block:1px solid var(--pr-line); }
.pr-output { margin:8px 12px; border-bottom:1px solid var(--pr-line); padding-bottom:10px; font-size:11px; }
.pr-output summary { cursor:pointer; color:#c0ccd2; padding:5px 0; }
.pr-output pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:220px; overflow:auto; font:inherit; line-height:1.7; color:#91a2ab; }
.pr-pane { max-width:none; background:#040809; min-height:100%; }
.pr-pane-stage { height:auto; aspect-ratio:1.6; overflow-x:auto; }
.pr-pane-stage svg { min-width:580px; position:static; height:100%; }
.pr-pane-head { flex-wrap:wrap; }
@media(max-width:1290px) { .pr-left{flex-basis:156px} .pr-right{flex-basis:190px} .pr-head-meta{gap:8px} .pr-mark span{display:none} }
@media(max-width:1080px) { .pr-right{display:flex;flex-basis:170px} .pr-left{flex-basis:145px} .pr-head-meta span:first-child{display:none} }
@media(max-width:800px) { .pr-overlay{padding:0} .pr-head{height:auto;min-height:54px;flex-wrap:wrap;padding:10px;gap:10px} .pr-head-meta{display:none} .pr-body{overflow:auto;display:grid;grid-template-columns:1fr} .pr-center{min-height:460px;grid-row:1} .pr-stage{overflow-x:auto} .pr-stage svg{min-width:740px} .pr-left,.pr-right{overflow:visible;border:0} .pr-left{display:grid;grid-template-columns:1fr 1fr} .pr-foot{font-size:8px} }
@media(prefers-reduced-motion:reduce) { .pr-orbit{animation:none!important} }

`;

    function StyleTag() {
      return h('style', { 'data-virtual-lab': '1' }, CSS);
    }

    /* ---------------------------------------------------------------- */
    /* data                                                              */
    /* ---------------------------------------------------------------- */

    const API_BASE = '/virtual-lab/v1/api';

    async function getJson(path) {
      const res = await fetch(API_BASE + path, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }

    async function postJson(path, body) {
      const res = await fetch(API_BASE + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body ?? {}),
      });
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        return { ok: false, error: text.slice(0, 400) };
      }
    }

    function useResearchState(sessionId) {
      const [state, setState] = useState({ run: null, runs: [], error: null, loading: true, stale: false });
      const timer = useRef(null);
      const alive = useRef(true);

      const load = useCallback(async () => {
        try {
          const q = sessionId ? `?session=${encodeURIComponent(sessionId)}` : '';
          const data = await getJson('/state' + q);
          if (!alive.current) return undefined;
          setState({ run: data.run ?? null, runs: data.runs ?? [], error: null, loading: false, stale: false });
          return data.run;
        } catch (error) {
          if (!alive.current) return undefined;
          setState((prev) => ({ ...prev, loading: false, stale: true, error: String(error?.message ?? error) }));
          return undefined;
        }
      }, [sessionId]);

      useEffect(() => {
        alive.current = true;
        let cancelled = false;
        const schedule = (run) => {
          if (cancelled) return;
          const busy = run && (run.status === 'running' || run.status === 'awaiting-gate');
          timer.current = setTimeout(async () => {
            const next = await load();
            if (!cancelled) schedule(next);
          }, busy ? 1200 : 5000);
        };
        (async () => {
          const run = await load();
          if (!cancelled) schedule(run);
        })();
        return () => {
          cancelled = true;
          alive.current = false;
          if (timer.current) clearTimeout(timer.current);
        };
      }, [load]);

      const refresh = useCallback(async () => load(), [load]);
      return { ...state, refresh };
    }

    /* ---------------------------------------------------------------- */
    /* shared model helpers                                              */
    /* ---------------------------------------------------------------- */

    const PHASE_TIER = {
      intake: 'principal',
      direction: 'principal',
      'gate-direction': 'principal',
      roster: 'principal',
      plan: 'planner',
      'gate-plan': 'planner',
      implement: 'coder',
      critique: 'critic',
      verify: 'critic',
      review: 'reviewer',
      'gate-loop': 'reviewer',
      report: 'principal',
      done: 'principal',
    };

    const TIER_ACCENT = {
      principal: '#5ff3d8',
      planner: '#8f7dff',
      coder: '#5fb8ff',
      critic: '#ff5fbf',
      reviewer: '#ffc46b',
      scientist: '#6d8d88',
    };

    const ACTOR_LABEL = { system: 'SYS', human: 'HUMAN', principal: 'A', planner: 'B', coder: 'C', critic: 'CRIT', reviewer: 'D' };

    const PHASE_ZH = {
      intake: '规范化',
      direction: 'Tutor 定方向',
      'gate-direction': '闸门 1',
      roster: '组建团队',
      plan: 'Plan 定计划',
      'gate-plan': '闸门 2',
      implement: 'Coding',
      critique: 'Critic',
      verify: '真实执行',
      review: 'Examinant',
      'gate-loop': '闸门判定',
      report: 'Report',
      done: '完成',
    };

    const PHASE_EN = {
      intake: 'intake',
      direction: 'Tutor direction',
      'gate-direction': 'gate 1',
      roster: 'team',
      plan: 'Plan',
      'gate-plan': 'gate 2',
      implement: 'Coding',
      critique: 'Critic',
      verify: 'verify',
      review: 'Examinant',
      'gate-loop': 'gate',
      report: 'Report',
      done: 'done',
    };

    function phaseLabelOf(phase, lang) {
      return (lang === 'zh' ? PHASE_ZH : PHASE_EN)[phase] ?? phase;
    }

    function statusColor(status) {
      if (status === 'passed') return 'var(--dsw-alias-state-success-primary)';
      if (status === 'failed' || status === 'error') return 'var(--dsw-alias-state-error-primary)';
      if (status === 'stopped') return 'var(--dsw-alias-state-idle-primary)';
      if (status === 'awaiting-gate') return '#ffc46b';
      return '#5ff3d8';
    }

    function statusLabel(status, lang) {
      const zh = { passed: '通过', failed: '未通过', stopped: '已终止', error: '出错', 'awaiting-gate': '等待确认', running: '运行中' };
      const en = { passed: 'passed', failed: 'failed', stopped: 'stopped', error: 'error', 'awaiting-gate': 'awaiting', running: 'running' };
      return (lang === 'zh' ? zh : en)[status] ?? status;
    }

    function agentState(run, tier) {
      if (!run) return 'idle';
      const current = PHASE_TIER[run.phase] ?? 'principal';
      const active = run.status === 'running' || run.status === 'awaiting-gate';
      const seen = (run.events ?? []).some((e) => e.actor === tier);
      if (tier === current && active) return 'live';
      if (seen) return 'done';
      return 'idle';
    }

    function stateLabel(state, lang) {
      if (state === 'live') return lang === 'zh' ? '运行中' : 'LIVE';
      if (state === 'done') return lang === 'zh' ? '已完成' : 'DONE';
      return lang === 'zh' ? '待命' : 'IDLE';
    }

    function coreAgents(run) {
      const roster = run?.roster ?? [];
      return ['principal', 'planner', 'coder', 'critic', 'reviewer']
        .map((tier) => roster.find((a) => a.tier === tier))
        .filter(Boolean);
    }

    /* ---------------------------------------------------------------- */
    /* NEXUS HUD (full console)                                          */
    /* ---------------------------------------------------------------- */

    function NexusHud({ sessionId, lang, onClose }) {
      const { run, stale, refresh } = useResearchState(sessionId);
      const [busy, setBusy] = useState(false);
      const [note, setNote] = useState('');
      const [msg, setMsg] = useState(null);

      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [onClose]);

      const act = useCallback(
        async (action) => {
          if (!run) return;
          setBusy(true);
          setMsg(null);
          try {
            const res = await postJson('/action', { runId: run.id, action, note });
            setMsg(res && res.ok ? { kind: 'ok', text: action } : { kind: 'error', text: (res && res.error) || 'failed' });
            if (res && res.ok) setNote('');
            await refresh();
          } catch (error) {
            setMsg({ kind: 'error', text: String(error && error.message ? error.message : error) });
          } finally {
            setBusy(false);
          }
        },
        [run, note, refresh],
      );

      const events = (run && run.events) || [];
      const core = coreAgents(run);
      const last = run && run.iterations && run.iterations.length ? run.iterations[run.iterations.length - 1] : null;
      const awaiting = run && run.status === 'awaiting-gate' && run.gate;
      const current = run ? PHASE_TIER[run.phase] : null;
      const live = run && (run.status === 'running' || run.status === 'awaiting-gate');
      const byActor = (tier) => events.filter((e) => e.actor === tier);

      /* orbital ticks + nodes */
      const ticks = [];
      for (let i = 0; i < 72; i += 1) {
        const ang = (Math.PI * 2 * i) / 72;
        const long = i % 6 === 0;
        ticks.push(
          h('line', {
            key: 't' + i,
            x1: 50 + (long ? 43 : 45.4) * Math.cos(ang),
            y1: 50 + (long ? 43 : 45.4) * Math.sin(ang),
            x2: 50 + 48 * Math.cos(ang),
            y2: 50 + 48 * Math.sin(ang),
            stroke: '#5ff3d8',
            strokeOpacity: long ? 0.55 : 0.2,
            strokeWidth: long ? 0.55 : 0.32,
          }),
        );
      }

      const nodes = core.map((a, i) => {
        const angle = (Math.PI * 2 * i) / core.length - Math.PI / 2;
        return { a, x: 50 + 38 * Math.cos(angle), y: 50 + 38 * Math.sin(angle) };
      });

      const orbital = h(
        'div',
        { className: 'vl-hud-orb' },
        h(
          'svg',
          { viewBox: '0 0 100 100', preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': true },
          h('circle', { cx: 50, cy: 50, r: 48, fill: 'none', stroke: '#5ff3d8', strokeOpacity: 0.18, strokeWidth: 0.4 }),
          h('g', null, ticks),
          h('circle', { cx: 50, cy: 50, r: 43, fill: 'none', stroke: '#5ff3d8', strokeOpacity: 0.1, strokeWidth: 0.3 }),
          h('circle', { cx: 50, cy: 50, r: 27, fill: 'none', stroke: '#5ff3d8', strokeOpacity: 0.12, strokeWidth: 0.3 }),
          h(
            'g',
            { className: 'vl-hud-orb-spin' },
            h('circle', {
              cx: 50,
              cy: 50,
              r: 38,
              fill: 'none',
              stroke: '#5ff3d8',
              strokeOpacity: 0.5,
              strokeWidth: 0.8,
              strokeDasharray: '14 62',
              strokeLinecap: 'round',
            }),
          ),
          h(
            'g',
            { className: 'vl-hud-orb-spin-rev' },
            h('circle', {
              cx: 50,
              cy: 50,
              r: 27,
              fill: 'none',
              stroke: '#8f7dff',
              strokeOpacity: 0.45,
              strokeWidth: 0.6,
              strokeDasharray: '9 40',
              strokeLinecap: 'round',
            }),
          ),
          nodes.map((n) =>
            h('line', {
              key: 'l' + n.a.id,
              x1: 50,
              y1: 50,
              x2: n.x,
              y2: n.y,
              stroke: TIER_ACCENT[n.a.tier] || '#6d8d88',
              strokeOpacity: 0.16,
              strokeWidth: 0.3,
            }),
          ),
          nodes.map((n) =>
            h('circle', {
              key: 'n' + n.a.id,
              cx: n.x,
              cy: n.y,
              r: 2.2,
              fill: TIER_ACCENT[n.a.tier] || '#6d8d88',
              fillOpacity: agentState(run, n.a.tier) === 'idle' ? 0.4 : 1,
            }),
          ),
        ),
        h(
          'div',
          { className: 'vl-hud-core' },
          h('b', null, 'NX'),
          h('span', null, String((run && run.iteration) || 0).padStart(2, '0') + ' · LOCAL / CORE'),
        ),
      );

      const railRows = core
        .map((a) => {
          const n = byActor(a.tier).length;
          const st = agentState(run, a.tier);
          return {
            k: (ACTOR_LABEL[a.tier] || '') + ' ' + pickLocalized(a.title, lang),
            v: String(n),
            u: stateLabel(st, lang),
            pct: Math.min(100, n * 12),
          };
        })
        .concat([
          {
            k: lang === 'zh' ? '循环轮次' : 'ITERATION',
            v: String((run && run.iteration) || 0),
            u: '/ ' + String((run && run.brief && run.brief.maxIterations) || '-'),
            pct: Math.min(100, (((run && run.iteration) || 0) / ((run && run.brief && run.brief.maxIterations) || 1)) * 100),
          },
          {
            k: t(lang, 'score'),
            v: last && last.review ? String(last.review.weightedScore) : '-',
            u: '/100',
            pct: (last && last.review && last.review.weightedScore) || 0,
          },
        ]);

      const cells = core.map((a, i) => {
        const mine = byActor(a.tier);
        const tail = mine.length ? mine[mine.length - 1].text : lang === 'zh' ? '尚无输出' : 'no output yet';
        const st = agentState(run, a.tier);
        return h(
          'div',
          { className: 'vl-hud-cell', key: a.id },
          h(
            'div',
            { className: 'vl-hud-cell-head' },
            h('b', null, 'R' + (i + 1) + ' / ' + (ACTOR_LABEL[a.tier] || '') + ' ' + pickLocalized(a.title, lang)),
            h('span', { className: 'vl-nx-state vl-nx-state-' + st }, stateLabel(st, lang)),
          ),
          h('div', { className: 'vl-hud-cell-text' }, tail),
          h(
            'div',
            { className: 'vl-hud-spark' },
            (mine.length ? mine.slice(-14) : [null]).map((e, j) =>
              h('i', { key: j, className: e && e.actor === current ? 'hot' : '', style: { height: (e ? 40 + Math.min(60, (j + 1) * 7) : 8) + '%' } }),
            ),
          ),
        );
      });

      const logCell = h(
        'div',
        { className: 'vl-hud-cell', key: 'log' },
        h('div', { className: 'vl-hud-cell-head' }, h('b', null, 'R6 / ' + (lang === 'zh' ? '采样记录' : 'SAMPLE LOG')), h('span', null, String(events.length))),
        h(
          'div',
          { className: 'vl-hud-log' },
          events.slice(-6).map((e) => h('div', { key: e.seq }, h('b', null, (ACTOR_LABEL[e.actor] || e.actor) + ' '), e.text.slice(0, 70))),
        ),
      );

      const header = h(
        'div',
        { className: 'vl-hud-top' },
        h('span', { className: 'vl-nx-dot' + (live ? ' vl-nx-dot-live' : ''), style: { background: live ? '#5ff3d8' : '#6d8d88' } }),
        h('div', { className: 'vl-hud-brand' }, h('b', null, 'NEXUS'), h('span', null, 'VIRTUAL LAB / OBSERVATORY')),
        h('span', { className: 'vl-hud-conn' }, stale ? (lang === 'zh' ? '● 连接中断' : '● offline') : '● ' + (run ? run.id : '-')),
        h(
          'div',
          { className: 'vl-hud-tabs' },
          h('span', { className: 'vl-hud-tab vl-hud-tab-on' }, lang === 'zh' ? '环状运筹' : 'ORBITAL'),
          run ? h('span', { className: 'vl-hud-tab' }, phaseLabelOf(run.phase, lang)) : null,
          run ? h('span', { className: 'vl-hud-tab' }, '#' + String(run.iteration || 0)) : null,
        ),
        h('span', { className: 'vl-nx-spacer' }),
        awaiting ? h('button', { className: 'vl-nx-btn', type: 'button', disabled: busy, onClick: () => act('approve') }, lang === 'zh' ? '确认' : 'Approve') : null,
        awaiting
          ? h('button', { className: 'vl-nx-btn vl-nx-btn-hot', type: 'button', disabled: busy || !note.trim(), onClick: () => act('reject') }, lang === 'zh' ? '驳回' : 'Reject')
          : null,
        run ? h('button', { className: 'vl-nx-btn vl-nx-btn-hot', type: 'button', disabled: busy, onClick: () => act('stop') }, lang === 'zh' ? '停止' : 'Stop') : null,
        h('button', { className: 'vl-nx-btn', type: 'button', onClick: onClose }, t(lang, 'close')),
      );

      if (!run) {
        return h(
          'div',
          { className: 'vl-nx' },
          h(StyleTag),
          h(
            'div',
            { className: 'vl-nx-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'NEXUS', onMouseDown: (e) => { if (e.target === e.currentTarget) onClose(); } },
            h('div', { className: 'vl-nx-frame' }, header, h('div', { style: { padding: 24 } }, h('div', { className: 'vl-nx-empty' }, t(lang, 'noRun')))),
          ),
        );
      }

      return h(
        'div',
        { className: 'vl-nx' },
        h(StyleTag),
        h(
          'div',
          { className: 'vl-nx-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'NEXUS', onMouseDown: (e) => { if (e.target === e.currentTarget) onClose(); } },
          h(
            'div',
            { className: 'vl-nx-frame' },
            h(
              'div',
              { className: 'vl-hud' },
              header,
              awaiting
                ? h(
                    'div',
                    { style: { padding: '8px 14px 0' } },
                    h(
                      'div',
                      { className: 'vl-nx-notice' },
                      h('div', { style: { letterSpacing: '.1em' } }, '⚠ ' + pickLocalized(run.gate.label, lang)),
                      h('div', { style: { color: '#c9d9d5', fontSize: 11.5 } }, t(lang, 'gateAwaitHint')),
                      h('textarea', { className: 'vl-nx-input', placeholder: t(lang, 'notePlaceholder'), value: note, onChange: (e) => setNote(e.target.value) }),
                      msg ? h('div', { style: { fontSize: 11, color: msg.kind === 'error' ? '#ff8fa3' : '#5ff3d8' } }, msg.text) : null,
                    ),
                  )
                : null,
              h(
                'div',
                { className: 'vl-hud-stage' },
                h(
                  'div',
                  { className: 'vl-hud-left' },
                  h('div', { className: 'vl-hud-cap' }, 'NEXUS / ANGULAR DISTRIBUTION'),
                  h('div', { className: 'vl-hud-cap' }, h('b', null, pickLocalized(run.direction && run.direction.title, lang) || (run.brief && run.brief.goal) || '-')),
                  orbital,
                  h('div', { className: 'vl-hud-cap' }, String((run.roster || []).length) + ' AGENTS · ' + String((run.counts && run.counts.turns) || 0) + ' TURNS · ' + String((run.counts && run.counts.execs) || 0) + ' EXEC'),
                ),
                h(
                  'div',
                  { className: 'vl-hud-band-wrap' },
                  h('div', { className: 'vl-hud-band' }),
                  h(
                    'div',
                    { className: 'vl-hud-band-meta' },
                    h('span', null, lang === 'zh' ? '神经传导 · 负载流映射' : 'NEURAL CONDUIT'),
                    h('span', null, '1x ' + (lang === 'zh' ? '原生' : 'native')),
                  ),
                  h('div', { className: 'vl-hud-band-mid' }, phaseLabelOf(run.phase, lang)),
                  h(
                    'div',
                    { className: 'vl-hud-band-meta' },
                    h('span', null, (run.direction && run.direction.successCriteria && run.direction.successCriteria.length ? run.direction.successCriteria.length : 0) + ' ' + (lang === 'zh' ? '条成功判据' : 'criteria')),
                    h('span', null, run.report ? (lang === 'zh' ? '报告已生成' : 'report ready') : ''),
                  ),
                ),
                h(
                  'div',
                  { className: 'vl-hud-rail' },
                  railRows.map((r, i) =>
                    h(
                      'div',
                      { className: 'vl-hud-rail-row', key: i },
                      h('div', { className: 'vl-hud-rail-top' }, h('span', null, r.k), h('span', null, r.u)),
                      h('div', { className: 'vl-hud-rail-num' }, r.v),
                      h('div', { className: 'vl-hud-hair' }, h('i', { style: { width: Math.max(2, Math.min(100, r.pct)) + '%' } })),
                    ),
                  ),
                ),
              ),
              h('div', { className: 'vl-hud-grid' }, cells, logCell),
              h(
                'div',
                { className: 'vl-hud-foot' },
                h('span', null, 'NEXUS · ' + run.id),
                h('span', null, pickLocalized(run.domainLabel, lang) || run.domainId || ''),
                h('span', null, statusLabel(run.status, lang)),
                h(
                  'span',
                  null,
                  (lang === 'zh' ? '轻量 ' : 'turns ') + String((run.counts && run.counts.turns) || 0) +
                    ' · ' + (lang === 'zh' ? '子AGENT ' : 'tasks ') + String((run.counts && run.counts.tasks) || 0) +
                    ' · ' + (lang === 'zh' ? '命令 ' : 'exec ') + String((run.counts && run.counts.execs) || 0),
                ),
              ),
            ),
          ),
        ),
      );
    }

    /* ---------------------------------------------------------------- */
    /* inline card at the tool call                                      */
    /* ---------------------------------------------------------------- */

    function NexusInline(props) {
      const lang = useMemo(detectLang, []);
      const [open, setOpen] = useState(false);
      const { run } = useResearchState(props.sessionId);

      const events = (run && run.events) || [];
      const current = run ? PHASE_TIER[run.phase] : null;
      const core = coreAgents(run);
      const last = run && run.iterations && run.iterations.length ? run.iterations[run.iterations.length - 1] : null;

      const head = h(
        'div',
        { className: 'vl-nx vl-card-head' },
        h('span', { className: 'vl-nx-dot' + (run && (run.status === 'running' || run.status === 'awaiting-gate') ? ' vl-nx-dot-live' : ''), style: { background: run ? statusColor(run.status) : '#6d8d88' } }),
        h('b', { style: { letterSpacing: '.26em', color: '#eafffb', fontSize: 13 } }, 'NEXUS'),
        h(
          'span',
          { style: { fontSize: 10, letterSpacing: '.12em', color: '#6d8d88', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
          run ? phaseLabelOf(run.phase, lang) + ' · #' + String(run.iteration || 0) + (last && last.review ? ' · ' + String(last.review.weightedScore) + '/100' : '') : '-',
        ),
        h('span', { className: 'vl-nx-spacer' }),
        run ? h('span', { className: 'vl-nx-tag' }, statusLabel(run.status, lang)) : null,
        run ? h('button', { className: 'vl-nx-btn', type: 'button', onClick: () => { if (openLabTab) openLabTab(); else setOpen(true); } }, t(lang, 'expand')) : null,
      );

      let body;
      if (!run) {
        body = h('div', { className: 'vl-nx-empty', style: { padding: '10px 12px' } }, t(lang, 'noRun'));
      } else {
        body = h(
          'div',
          { className: 'vl-card-body' },
          h(
            'div',
            { className: 'vl-card-col vl-card-col-status' },
            h('div', { className: 'vl-sect' }, lang === 'zh' ? 'AGENT 状态' : 'AGENT STATUS'),
            core.map((a) => {
              const st = agentState(run, a.tier);
              return h(
                'div',
                { className: 'vl-agent-row', key: a.id },
                h('span', { className: 'vl-nx-dot' + (st === 'live' ? ' vl-nx-dot-live' : ''), style: { background: TIER_ACCENT[a.tier] || '#6d8d88', opacity: st === 'idle' ? 0.35 : 1 } }),
                h('span', { className: 'vl-agent-name' }, (ACTOR_LABEL[a.tier] || '') + ' ' + pickLocalized(a.title, lang)),
                h('span', { className: 'vl-nx-state vl-nx-state-' + st }, stateLabel(st, lang)),
              );
            }),
          ),
          h(
            'div',
            { className: 'vl-card-col vl-card-col-feed' },
            h('div', { className: 'vl-sect' }, lang === 'zh' ? '内容流' : 'TEXT STREAM'),
            events.length
              ? events.slice(-5).map((e) =>
                  h(
                    'div',
                    {
                      key: e.seq,
                      className:
                        'vl-nx-line' +
                        (e.actor === current ? ' vl-nx-line-live' : '') +
                        (e.kind === 'error' ? ' vl-nx-line-error' : e.kind === 'gate' ? ' vl-nx-line-gate' : ''),
                    },
                    h('span', { className: 'vl-nx-line-who' }, ACTOR_LABEL[e.actor] || e.actor),
                    h('span', { className: 'vl-nx-line-text', style: { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, e.text),
                  ),
                )
              : h('div', { className: 'vl-nx-empty' }, lang === 'zh' ? '等待输出…' : 'awaiting output…'),
          ),
        );
      }

      return h(
        'div',
        { className: 'vl-nx' },
        h(StyleTag),
        h('div', { className: 'vl-card' }, head, body),
        open ? h(InstrumentConsole, { sessionId: props.sessionId, lang, onClose: () => setOpen(false) }) : null,
      );
    }

    /* ---------------------------------------------------------------- */
    /* right-sidebar pane: NEXUS as a real tab body (in-flow, narrow)     */
    /* ---------------------------------------------------------------- */

    /* NEXUS horizontal band: layered horizontal particle streams with a bright
       horizon line and a travelling highlight. Everything is inline-styled
       except the keyframes, because class-driven versions did not occupy space
       in the tab body. */
    function NexusBand({ run, lang, height }) {
      const px = (typeof height === 'number' ? height : 84) + 'px';
      const events = run && run.events ? run.events.length : 0;
      const execs = (run && run.counts && run.counts.execs) || 0;
      const live = run && (run.status === 'running' || run.status === 'awaiting-gate');
      const phase = run ? phaseLabelOf(run.phase, lang) : '—';

      const layer = (extra, anim) =>
        h('div', {
          style: Object.assign(
            {
              position: 'absolute',
              left: 0,
              right: 0,
              pointerEvents: 'none',
              backgroundRepeat: 'repeat-x',
            },
            extra,
            anim ? { animation: anim } : null,
          ),
        });

      return h(
        'div',
        {
          style: {
            position: 'relative',
            width: '100%',
            height: px,
            minHeight: px,
            flex: '0 0 auto',
            overflow: 'hidden',
            borderTop: '1px solid rgba(95,243,216,0.22)',
            borderBottom: '1px solid rgba(95,243,216,0.22)',
            background:
              'radial-gradient(140% 120% at 50% 50%, rgba(95,243,216,0.10), rgba(4,10,15,0) 72%)',
          },
        },
        /* horizontal scan lines (the base texture) */
        layer(
          {
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(234,255,251,0.95) 0px, rgba(234,255,251,0.95) 1px, rgba(234,255,251,0) 1px, rgba(234,255,251,0) 4px)',
            opacity: 0.72,
          },
          null,
        ),
        /* denser core around the horizon, like the reference's bright middle */
        layer(
          {
            top: '36%',
            height: '30%',
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(234,255,251,1) 0px, rgba(234,255,251,1) 1px, rgba(234,255,251,0) 1px, rgba(234,255,251,0) 3px)',
            opacity: 0.85,
          },
          null,
        ),
        /* three moving dark cutters turn those lines into drifting dashes,
           each covering a different vertical slice so rows vary */
        layer(
          {
            top: 0,
            height: '36%',
            backgroundImage:
              'repeating-linear-gradient(90deg, rgba(4,10,15,0.94) 0px, rgba(4,10,15,0.94) 13px, rgba(4,10,15,0) 13px, rgba(4,10,15,0) 47px)',
            backgroundSize: '240px 100%',
            opacity: 0.9,
          },
          'vl-band-run-a 3.2s linear infinite',
        ),
        layer(
          {
            top: '32%',
            height: '36%',
            backgroundImage:
              'repeating-linear-gradient(90deg, rgba(4,10,15,0.94) 0px, rgba(4,10,15,0.94) 21px, rgba(4,10,15,0) 21px, rgba(4,10,15,0) 73px)',
            backgroundSize: '360px 100%',
            opacity: 0.9,
          },
          'vl-band-run-b 6.4s linear infinite reverse',
        ),
        layer(
          {
            top: '64%',
            height: '36%',
            backgroundImage:
              'repeating-linear-gradient(90deg, rgba(4,10,15,0.94) 0px, rgba(4,10,15,0.94) 7px, rgba(4,10,15,0) 7px, rgba(4,10,15,0) 29px)',
            backgroundSize: '180px 100%',
            opacity: 0.9,
          },
          'vl-band-run-c 4.6s linear infinite',
        ),
        /* violet long smears on top */
        layer(
          {
            top: '22%',
            bottom: '22%',
            backgroundImage:
              'repeating-linear-gradient(0deg, rgba(143,125,255,0.5) 0px, rgba(143,125,255,0.5) 1px, rgba(143,125,255,0) 1px, rgba(143,125,255,0) 11px)',
            opacity: 0.22,
          },
          null,
        ),
        /* bright horizon line */
        h('div', {
          style: {
            position: 'absolute',
            left: '5%',
            right: '5%',
            top: '50%',
            height: '1px',
            background: 'linear-gradient(90deg, rgba(95,243,216,0), rgba(95,243,216,1), rgba(95,243,216,0))',
            boxShadow: '0 0 14px rgba(95,243,216,0.65)',
            pointerEvents: 'none',
          },
        }),
        /* travelling highlight */
        h('div', {
          style: {
            position: 'absolute',
            top: 0,
            bottom: 0,
            width: '40%',
            background: 'linear-gradient(90deg, rgba(234,255,251,0), rgba(234,255,251,0.20), rgba(234,255,251,0))',
            pointerEvents: 'none',
            animation: 'vl-band-sweep 5.5s ease-in-out infinite',
          },
        }),
        /* labels */
        h(
          'div',
          {
            style: {
              position: 'relative',
              zIndex: 2,
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              padding: '5px 10px',
              fontSize: '8px',
              letterSpacing: '.16em',
              color: '#8fbab3',
            },
          },
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } },
            h('span', null, lang === 'zh' ? '神经传导 · 负载流映射' : 'NEURAL CONDUIT'),
            h('span', { style: { color: live ? '#5ff3d8' : '#6d8d88' } }, live ? '1x LIVE' : '1x IDLE'),
          ),
          h(
            'div',
            {
              style: {
                alignSelf: 'center',
                padding: '1px 8px',
                borderRadius: '3px',
                background: 'rgba(4,10,15,0.72)',
                fontSize: '11px',
                letterSpacing: '.14em',
                color: '#eafffb',
                textShadow: '0 0 10px rgba(95,243,216,0.55)',
                whiteSpace: 'nowrap',
              },
            },
            phase,
          ),
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } },
            h('span', null, events + ' EV'),
            h('span', null, execs + ' EXEC'),
          ),
        ),
      );
    }

    function NexusPane(props) {
      const lang = useMemo(detectLang, []);
      const sessionId = props && props.sessionId;
      const { run, stale, refresh } = useResearchState(sessionId);
      const [busy, setBusy] = useState(false);
      const [note, setNote] = useState('');
      const [msg, setMsg] = useState(null);

      const act = useCallback(
        async (action) => {
          if (!run) return;
          setBusy(true);
          setMsg(null);
          try {
            const res = await postJson('/action', { runId: run.id, action, note });
            setMsg(res && res.ok ? { kind: 'ok', text: action } : { kind: 'error', text: (res && res.error) || 'failed' });
            if (res && res.ok) setNote('');
            await refresh();
          } catch (error) {
            setMsg({ kind: 'error', text: String(error && error.message ? error.message : error) });
          } finally {
            setBusy(false);
          }
        },
        [run, note, refresh],
      );

      if (!run) {
        return h(
          'div',
          { className: 'vl-nx vl-pane' },
          h(StyleTag),
          h('div', { className: 'vl-pane-head' }, h('b', null, 'NEXUS'), h('span', { className: 'vl-pane-sub' }, 'VIRTUAL LAB')),
          h('div', { className: 'vl-nx-empty' }, t(lang, 'noRun')),
        );
      }

      const events = run.events || [];
      const core = coreAgents(run);
      const last = run.iterations && run.iterations.length ? run.iterations[run.iterations.length - 1] : null;
      const awaiting = run.status === 'awaiting-gate' && run.gate;
      const current = PHASE_TIER[run.phase];
      const live = run.status === 'running' || run.status === 'awaiting-gate';
      const byActor = (tier) => events.filter((e) => e.actor === tier);

      const STAGE_STEPS = [
        { key: 'direction', zh: 'Tutor 定方向', en: 'Tutor direction', phases: ['intake', 'direction', 'gate-direction'] },
        { key: 'plan', zh: 'Plan 定计划', en: 'Plan', phases: ['roster', 'plan', 'gate-plan'] },
        { key: 'loop', zh: 'C↔D 循环', en: 'C↔D loop', phases: ['implement', 'critique', 'verify', 'review', 'gate-loop'] },
        { key: 'report', zh: 'Report', en: 'Report', phases: ['report', 'done'] },
      ];
      const stageAt = Math.max(0, STAGE_STEPS.findIndex((s) => s.phases.includes(run.phase)));

      /* SVG orbital. The earlier "SVG does not paint" conclusion was wrong: the
         page was serving a cached bundle, so none of those edits ever loaded. */
      const ticks = [];
      for (let i = 0; i < 72; i += 1) {
        const ang = (Math.PI * 2 * i) / 72;
        const long = i % 6 === 0;
        ticks.push(
          h('line', {
            key: 't' + i,
            x1: 50 + (long ? 43 : 45.2) * Math.cos(ang),
            y1: 50 + (long ? 43 : 45.2) * Math.sin(ang),
            x2: 50 + 47.5 * Math.cos(ang),
            y2: 50 + 47.5 * Math.sin(ang),
            stroke: '#5ff3d8',
            strokeOpacity: long ? 0.55 : 0.2,
            strokeWidth: long ? 0.7 : 0.4,
          }),
        );
      }
      const nodePos = core.map((a, i) => {
        const angle = (Math.PI * 2 * i) / core.length - Math.PI / 2;
        return { a, x: 50 + 37 * Math.cos(angle), y: 50 + 37 * Math.sin(angle) };
      });

      const orbital = h(
        'div',
        { style: { position: 'relative', width: '100%', height: '196px', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '4px 0' } },
        h(
          'svg',
          { width: '190', height: '190', viewBox: '0 0 100 100', 'aria-hidden': true, style: { display: 'block' } },
          h('circle', { cx: 50, cy: 50, r: 47.5, fill: 'none', stroke: '#5ff3d8', strokeOpacity: 0.2, strokeWidth: 0.5 }),
          h('g', null, ticks),
          h('circle', { cx: 50, cy: 50, r: 37, fill: 'none', stroke: '#5ff3d8', strokeOpacity: 0.12, strokeWidth: 0.4 }),
          h('circle', { cx: 50, cy: 50, r: 25, fill: 'none', stroke: '#5ff3d8', strokeOpacity: 0.1, strokeWidth: 0.4 }),
          h(
            'g',
            { className: 'vl-hud-orb-spin' },
            h('circle', { cx: 50, cy: 50, r: 41, fill: 'none', stroke: '#5ff3d8', strokeOpacity: 0.75, strokeWidth: 1.1, strokeDasharray: '16 60', strokeLinecap: 'round' }),
          ),
          h(
            'g',
            { className: 'vl-hud-orb-spin-rev' },
            h('circle', { cx: 50, cy: 50, r: 31, fill: 'none', stroke: '#8f7dff', strokeOpacity: 0.6, strokeWidth: 0.9, strokeDasharray: '10 44', strokeLinecap: 'round' }),
          ),
          nodePos.map((n) =>
            h('line', { key: 'l' + n.a.id, x1: 50, y1: 50, x2: n.x, y2: n.y, stroke: TIER_ACCENT[n.a.tier] || '#6d8d88', strokeOpacity: 0.22, strokeWidth: 0.4 }),
          ),
          nodePos.map((n) =>
            h('circle', {
              key: 'n' + n.a.id,
              cx: n.x,
              cy: n.y,
              r: 2.6,
              fill: TIER_ACCENT[n.a.tier] || '#6d8d88',
              fillOpacity: agentState(run, n.a.tier) === 'idle' ? 0.45 : 1,
            }),
          ),
        ),
        h(
          'div',
          { style: { position: 'absolute', left: 0, right: 0, top: '50%', marginTop: '-21px', textAlign: 'center', pointerEvents: 'none' } },
          h('div', { style: { fontSize: '26px', letterSpacing: '.16em', color: '#eafffb', textShadow: '0 0 18px rgba(95,243,216,0.7)', lineHeight: 1.1 } }, 'NX'),
          h('div', { style: { fontSize: '8px', letterSpacing: '.24em', color: '#6d8d88', marginTop: '3px' } }, String(run.iteration || 0).padStart(2, '0') + ' · CORE'),
        ),
      );

      const stageBar = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', flexWrap: 'wrap', paddingBottom: '2px' } },
        STAGE_STEPS.flatMap((s, i) => {
          const el = h(
            'span',
            {
              key: s.key,
              style: {
                fontSize: '9.5px',
                letterSpacing: '.06em',
                color: i === stageAt ? '#eafffb' : i < stageAt ? '#5ff3d8' : '#6d8d88',
                borderBottom: i === stageAt ? '1px solid #5ff3d8' : '1px solid transparent',
                paddingBottom: '1px',
                whiteSpace: 'nowrap',
              },
            },
            lang === 'zh' ? s.zh : s.en,
          );
          return i === 0 ? [el] : [h('span', { key: s.key + 'a', style: { fontSize: '9px', color: '#3f5a56' } }, '›'), el];
        }),
      );

      return h(
        'div',
        { className: 'vl-nx vl-pane' },
        h(StyleTag),

        /* header */
        h(
          'div',
          { className: 'vl-pane-head' },
          h('span', { className: 'vl-nx-dot' + (live ? ' vl-nx-dot-live' : ''), style: { background: live ? '#5ff3d8' : '#6d8d88' } }),
          h('b', null, 'NEXUS'),
          h('span', { className: 'vl-nx-spacer' }),
          h('span', { className: 'vl-nx-tag' }, stale ? (lang === 'zh' ? '连接中断' : 'offline') : statusLabel(run.status, lang)),
        ),
        h('div', { className: 'vl-pane-sub' }, phaseLabelOf(run.phase, lang) + ' · #' + String(run.iteration || 0) + ' · ' + (pickLocalized(run.domainLabel, lang) || run.domainId || '')),

        /* orbital + stage progress + event-horizon band */
        orbital,
        stageBar,
        h(NexusBand, { run, lang, height: 80 }),
        h(
          'div',
          { className: 'vl-pane-sub' },
          String((run.roster || []).length) + ' AGENTS · ' + String((run.counts && run.counts.turns) || 0) + ' TURNS · ' + String((run.counts && run.counts.execs) || 0) + ' EXEC',
        ),

        /* gate */
        awaiting
          ? h(
              'div',
              { className: 'vl-nx-notice' },
              h('div', { style: { letterSpacing: '.1em' } }, '⚠ ' + pickLocalized(run.gate.label, lang)),
              h('textarea', { className: 'vl-nx-input', placeholder: t(lang, 'notePlaceholder'), value: note, onChange: (e) => setNote(e.target.value) }),
              h(
                'div',
                { className: 'vl-pane-actions' },
                h('button', { className: 'vl-nx-btn', type: 'button', disabled: busy, onClick: () => act('approve') }, t(lang, 'approve')),
                h('button', { className: 'vl-nx-btn vl-nx-btn-hot', type: 'button', disabled: busy || !note.trim(), onClick: () => act('reject') }, t(lang, 'reject')),
              ),
              msg ? h('div', { style: { fontSize: 10.5, color: msg.kind === 'error' ? '#ff8fa3' : '#5ff3d8' } }, msg.text) : null,
            )
          : null,

        /* metric rail */
        h(
          'div',
          { className: 'vl-pane-rail' },
          core.map((a) => {
            const n = byActor(a.tier).length;
            const st = agentState(run, a.tier);
            return h(
              'div',
              { className: 'vl-pane-rail-row', key: a.id },
              h(
                'div',
                { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px', fontSize: '9.5px', color: '#6d8d88' } },
                h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (ACTOR_LABEL[a.tier] || '') + ' ' + pickLocalized(a.title, lang)),
                h('span', { style: { flex: '0 0 auto', color: '#5ff3d8', whiteSpace: 'nowrap' } }, stateLabel(st, lang) + ' · ' + String(n)),
              ),
              h('div', { className: 'vl-hud-hair' }, h('i', { style: { width: Math.max(2, Math.min(100, n * 12)) + '%' } })),
            );
          }),
          h(
            'div',
            { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px', fontSize: '9.5px', color: '#6d8d88' } },
            h('span', null, t(lang, 'score')),
            h('b', { style: { flex: '0 0 auto', color: '#eafffb', fontSize: '12px', fontWeight: 500 } }, (last && last.review ? String(last.review.weightedScore) : '-') + ' /100'),
          ),
          h('div', { className: 'vl-hud-hair' }, h('i', { style: { width: Math.max(2, Math.min(100, (last && last.review && last.review.weightedScore) || 0)) + '%' } })),
        ),

        /* per-agent text: the readable part */
        h('div', { className: 'vl-sect' }, lang === 'zh' ? '各智能体状态与内容' : 'AGENT STATUS & CONTENT'),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          core.map((a) => {
            const mine = byActor(a.tier);
            const st = agentState(run, a.tier);
            const tail = mine.length ? mine[mine.length - 1].text : lang === 'zh' ? '尚无输出' : 'no output yet';
            return h(
              'div',
              { className: 'vl-pane-agent' + (st === 'live' ? ' vl-pane-agent-live' : ''), key: a.id },
              h(
                'div',
                { className: 'vl-pane-agent-head' },
                h('span', { className: 'vl-nx-dot', style: { background: TIER_ACCENT[a.tier] || '#6d8d88', opacity: st === 'idle' ? 0.35 : 1 } }),
                h('span', { className: 'vl-pane-agent-name' }, (ACTOR_LABEL[a.tier] || '') + ' ' + pickLocalized(a.title, lang)),
                h('span', { className: 'vl-nx-state vl-nx-state-' + st }, stateLabel(st, lang)),
              ),
              h('div', { className: 'vl-pane-agent-text' }, tail),
            );
          }),
        ),

        /* log */
        h('div', { className: 'vl-sect' }, lang === 'zh' ? '采样记录' : 'SAMPLE LOG'),
        h(
          'div',
          { className: 'vl-pane-log' },
          events.slice(-8).map((e) =>
            h('div', { key: e.seq, className: e.kind === 'error' ? 'vl-nx-line-error' : e.kind === 'gate' ? 'vl-nx-line-gate' : '' },
              h('b', null, (ACTOR_LABEL[e.actor] || e.actor) + ' '),
              e.text.slice(0, 90)),
          ),
        ),

        h(
          'div',
          { className: 'vl-pane-foot' },
          h('span', null, 'NEXUS · ' + run.id),
          run.status === 'running' || run.status === 'awaiting-gate'
            ? h('button', { className: 'vl-nx-btn vl-nx-btn-hot', type: 'button', disabled: busy, onClick: () => act('stop') }, t(lang, 'stop'))
            : null,
        ),
      );
    }

    /* ---------------------------------------------------------------- */
    /* PRECISION INSTRUMENT CONSOLE                                      */
    /* ---------------------------------------------------------------- */

    const PR_STATE = { pending: '#3c414a', running: '#7fd8cf', done: '#eef2f7', error: '#c1996a' };

    const PR_ORDER = [
      { id: 'A', tier: 'principal', zh: 'Tutor', en: 'Tutor', angle: -160 },
      { id: 'B', tier: 'planner', zh: 'Plan', en: 'Plan', angle: -110 },
      { id: 'C', tier: 'coder', zh: 'Coding', en: 'Coding', angle: -60 },
      { id: 'X', tier: 'critic', zh: 'Critic', en: 'Critic', angle: -10 },
      { id: 'D', tier: 'reviewer', zh: 'Examinant', en: 'Examinant', angle: 40 },
      { id: 'R', tier: 'report', zh: 'Report', en: 'Report', angle: 90 },
    ];

    const PR_PROGRESS = {
      intake: 0,
      direction: 1,
      'gate-direction': 1,
      roster: 1,
      plan: 2,
      'gate-plan': 2,
      implement: 3,
      critique: 4,
      verify: 4,
      review: 5,
      'gate-loop': 5,
      report: 6,
      done: 7,
    };

    function prNodeStatus(run, id, tier) {
      if (!run) return 'pending';
      const running = run.status === 'running' || run.status === 'awaiting-gate';
      if (id === 'R') {
        if (run.report) return 'done';
        return run.phase === 'report' ? 'running' : 'pending';
      }
      if (['failed', 'error'].includes(run.status) && PHASE_TIER[run.phase] === tier) return 'error';
      if (tier === 'critic' && run.phase === 'critique') return running ? 'running' : 'pending';
      const current = PHASE_TIER[run.phase];
      const seen = (run.events || []).some((e) => e.actor === tier);
      if (tier === current && running) return 'running';
      if (seen) return 'done';
      return 'pending';
    }

    /** Horizontal mission graph, matching the principal / planner / review sketch. */
    function prGeometry() {
      const positions = [[218,285,142],[535,285,48],[760,285,40],[1045,120.455,40],[1045,449.545,44],[600,590,0]];
      const nodes = PR_ORDER.map((n,i) => ({...n, x:positions[i][0], y:positions[i][1], r:positions[i][2]}));
      const links = [
        {from:'A',to:'B',d:'M360 285 C410 285 436 285 483 285',beam:'wide'},
        {from:'B',to:'C',d:'M587 285 C630 285 670 285 716 285',beam:'narrow'},
        {from:'C',to:'X',d:'M760 285 A190 190 0 0 1 1045 120.455',orbit:true},
        {from:'X',to:'D',d:'M1045 120.455 A190 190 0 0 1 1045 449.545',orbit:true},
        {from:'D',to:'C',loop:true,d:'M1045 449.545 A190 190 0 0 1 760 285',orbit:true},
        {from:'D',to:'R',d:'M1045 495 C1002 570 836 590 780 590'},
      ];
      // Distinct curves fan vertically, converging at the receiving node.
      // The same paths drive drawing and particle travel, keeping the flow attached.
      links.forEach(link => {
        const count=link.beam==='wide'?84:link.beam?48:link.orbit?18:24;
        link.fibers=Array.from({length:count},(_,j)=>{
          const t=j/(count-1)*2-1;
          if(link.beam==='wide') {
            const y=285+t*118;
            const x=218+Math.sqrt(142*142-(y-285)**2);
            return `M${x} ${y} C420 ${285+t*178} 430 ${285-t*98} 483 ${285+t*8}`;
          }
          if(link.beam) return `M587 ${285+t*18} C628 ${285+t*84} 668 ${285-t*74} 716 ${285+t*7}`;
          if(link.orbit) return link.d.replace('A190 190',`A${190+t*8} ${190+t*8}`);
          return `M1045 ${495+t*6} C1002 ${570+t*36} 836 ${590+t*30} 780 ${590+t*12}`;
        });
      });
      return {cx:218,cy:285,nodes,links};
    }
    const PR_GEO = prGeometry();

    function PrCore({ run, lang, progress, dense }) {
      const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const live = run?.status === 'running' && !reduced;
      const { nodes, links } = PR_GEO;
      const text = (x,y,value,size=10,color='#78838b',extra={}) => h('text',{x,y,fontSize:size < 12 ? size+2 : size,fill:color,...extra},value);
      const ring = (x,y,r,opacity=.2,extra={}) => h('circle',{cx:x,cy:y,r,fill:'none',stroke:'#c5d1d6',strokeWidth:.65,opacity,...extra});
      const latest = tier => (run?.events || []).filter(e=>e.actor===tier).slice(-1)[0]?.text || (lang==='zh'?'等待任务分配':'AWAITING ASSIGNMENT');
      const ticks = (x,y,r,count) => Array.from({length:count},(_,i)=>{
        const a=i/count*Math.PI*2, major=i%5===0;
        return h('line',{key:i,x1:x+Math.cos(a)*r,y1:y+Math.sin(a)*r,x2:x+Math.cos(a)*(r+(major?7:3)),y2:y+Math.sin(a)*(r+(major?7:3)),stroke:'#c5d1d6',strokeWidth:.6,opacity:major?.38:.16});
      });
      const stream = links.map((link,li)=>{
        const target=nodes.find(n=>n.id===link.to);
        const active=live && prNodeStatus(run,target.id,target.tier)==='running';
        const count=live?(active?(dense?112:64):(dense?18:10)):0;
        const color=link.loop?'#d4aab7':active?'#d9e8e6':'#9caeb9';
        return h('g',{key:li},
          h('path',{d:link.d,fill:'none',stroke:color,strokeOpacity:active?.38:.23,strokeWidth:.7,strokeDasharray:link.loop?'2 6':undefined}),
          // Each filament has its own deterministic curvature and travel time.
          link.fibers.map((path,j)=>h('path',{key:'f'+j,d:path,fill:'none',stroke:color,strokeWidth:active?.65:.45,opacity:active?.23:.10})),
          Array.from({length:count},(_,k)=>{
            const dur=active?1.8+(k%11)*.13:5+(k%7)*.2;
            const path=link.fibers[(k*13+li*7)%link.fibers.length];
            return h('g',{key:k,opacity:active?.75:.22},
              h('animateMotion',{path,dur:dur+'s',begin:-(k/count*dur)+'s',repeatCount:'indefinite',rotate:'auto'}),
              h('path',{d:`M-${active?10+k%17:5} ${(k%5-2)*.65} L0 ${(k%5-2)*.65}`,stroke:color,strokeWidth:.7,strokeLinecap:'round'}),
              h('circle',{r:.85,fill:color}));
          }));
      });
      const nodeEls=nodes.filter(n=>n.id!=='R').map((n,i)=>{
        const st=prNodeStatus(run,n.id,n.tier), active=st==='running';
        const col=PR_STATE[st];
        const principal=n.id==='A';
        return h('g',{key:n.id},
          h('title',null,`${lang==='zh'?n.zh:n.en}: ${latest(n.tier)}`),
          ring(n.x,n.y,n.r+12,.2),ring(n.x,n.y,n.r,.5,{stroke:col}),
          h('g',{className:live?'pr-orbit':'' ,style:{transformOrigin:`${n.x}px ${n.y}px`,animationDuration:(62+i*17)+'s',animationDirection:i%2?'reverse':'normal'}},
            ring(n.x,n.y,n.r-5,.25,{strokeDasharray:principal?'80 20 3 40 130 22':'24 12 2 46'}),
            ring(n.x,n.y,n.r+7,.35,{strokeDasharray:principal?'2 8 12 36':'2 10',stroke:active?'#a6c9c6':'#a6b2b8'})),
          ticks(n.x,n.y,n.r+17,principal?120:40),
          principal?h('g',null,
            ring(n.x,n.y,106,.12),ring(n.x,n.y,72,.08),
            Array.from({length:38},(_,j)=>{
              const a=j*2.39996,rr=48+(j*37%80),x=n.x+Math.cos(a)*rr,y=n.y+Math.sin(a)*rr;
              const a2=(j+7)*2.39996,r2=48+((j+7)*37%80);
              return h('g',{key:j},h('line',{x1:x,y1:y,x2:n.x+Math.cos(a2)*r2,y2:n.y+Math.sin(a2)*r2,stroke:'#a6bcc3',strokeWidth:.4,opacity:.13}),h('circle',{cx:x,cy:y,r:j%4===0?1.4:.7,fill:'#c4d4d8',opacity:.4}));
            })) : null,
          active&&live?h('circle',{cx:n.x,cy:n.y,r:n.r+8,fill:'none',stroke:col,strokeWidth:.6},h('animate',{attributeName:'r',values:`${n.r+7};${n.r+24}`,dur:'3.6s',repeatCount:'indefinite'}),h('animate',{attributeName:'opacity',values:'.4;0',dur:'3.6s',repeatCount:'indefinite'})):null,
          text(n.x,n.y+5,n.en,principal?32:n.id==='D'?12:15,'#dde5e8',{textAnchor:'middle',fontFamily:'Georgia, serif',fontWeight:300}),

          text(n.x,n.y+n.r+43,`0${i+1} / ${st==='running'?(run?.status==='awaiting-gate'?'HOLD':'ACTIVE'):st.toUpperCase()}`,8,active?'#9abdb8':'#69777f',{textAnchor:'middle',letterSpacing:2}));
      });
      const report=nodes[5],reportState=prNodeStatus(run,'R','report');
      return h('svg',{viewBox:'0 0 1180 700',preserveAspectRatio:'xMidYMid meet',role:'img','aria-label':lang==='zh'?'研究工作流：Tutor、Plan、Coding、Critic、Examinant、Report':'Research workflow'},
        h('g',{fontFamily:'ui-monospace, Consolas, monospace'},
          text(36,37,'VIRTUAL LAB / RESEARCH TOPOLOGY',9,'#657780',{letterSpacing:2.4}),
          text(36,54,'01 — ORCHESTRATION FIELD',7,'#40525b',{letterSpacing:2}),
          h('path',{d:'M36 78 V66 H150 M1140 78 V66 H1108 M36 634 V652 H68 M1140 634 V652 H1108',fill:'none',stroke:'#71868c',strokeWidth:.6,opacity:.35}),
          h('g',null,stream),h('g',null,nodeEls),
          text(58,492,lang==='zh'?'Tutor / 研究课题':'Tutor / RESEARCH TOPIC',9,'#8a9da5',{letterSpacing:1.6}),
          h('foreignObject',{x:58,y:503,width:330,height:86},
            h('div',{xmlns:'http://www.w3.org/1999/xhtml',style:{fontFamily:'inherit',fontSize:13,lineHeight:1.65,color:'#bac5ca',overflowWrap:'anywhere',maxHeight:84,overflowY:'auto'}},
              pickLocalized(run?.direction?.title,lang)||(lang==='zh'?'等待 Tutor 确定研究课题':'AWAITING TUTOR RESEARCH TOPIC'))),
          text(453,126,lang==='zh'?'Plan / 阶段计划':'Plan / RESEARCH PLAN',9,'#8a9da5',{letterSpacing:1.6}),
          text(453,146,latest('planner').slice(0,25),10,'#bac5ca'),
          text(678,390,latest('coder').slice(0,20),9,'#80939d'),
          h('rect',{x:420,y:557,width:360,height:64,fill:'#080c0f',stroke:PR_STATE[reportState],strokeOpacity:.4,strokeWidth:.7}),
          text(438,580,lang==='zh'?'06 / Report':'06 / Report',9,'#c0ccd2',{letterSpacing:2}),
          text(438,604,run?.report?(lang==='zh'?'报告已生成 · 展开角色输出阅读':'REPORT READY · EXPAND BELOW'):(lang==='zh'?'等待审查完成与结果汇总':'AWAITING REVIEW & SYNTHESIS'),9,'#697d87'),
          text(36,681,`ITERATION ${run?.iteration||0} / ${run?.brief?.maxIterations||'—'}`,8,'#5d727c',{letterSpacing:1.4}),
          text(1140,681,live?'● TRANSMITTING':run?.status==='awaiting-gate'?'○ AWAITING APPROVAL':'○ STANDBY',8,live?'#a6c9c6':'#5d727c',{textAnchor:'end',letterSpacing:1.4})));
    }

    function prPhaseStep(run) {
      if (!run) return 0;
      return PR_PROGRESS[run.phase] ?? 0;
    }

    function prElapsed(run) {
      if (!run) return '—';
      const ms = Math.max(0, (run.updatedAt || Date.now()) - (run.createdAt || Date.now()));
      const s = Math.round(ms / 1000);
      if (s < 60) return s + 's';
      const m = Math.floor(s / 60);
      return m + 'm ' + String(s % 60).padStart(2, '0') + 's';
    }

    function InstrumentConsole({ sessionId, lang, onClose }) {
      const { run, stale, refresh } = useResearchState(sessionId);
      const [busy, setBusy] = useState(false);
      const [note, setNote] = useState('');
      const [msg, setMsg] = useState(null);

      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [onClose]);

      const act = useCallback(
        async (action) => {
          if (!run) return;
          setBusy(true);
          setMsg(null);
          try {
            const res = await postJson('/action', { runId: run.id, action, note });
            setMsg(res && res.ok ? { kind: 'ok', text: action } : { kind: 'error', text: (res && res.error) || 'failed' });
            if (res && res.ok) setNote('');
            await refresh();
          } catch (error) {
            setMsg({ kind: 'error', text: String(error && error.message ? error.message : error) });
          } finally {
            setBusy(false);
          }
        },
        [run, note, refresh],
      );

      const events = (run && run.events) || [];
      const last = run && run.iterations && run.iterations.length ? run.iterations[run.iterations.length - 1] : null;
      const awaiting = run && run.status === 'awaiting-gate' && run.gate;
      const progress = prPhaseStep(run);
      const live = run && (run.status === 'running' || run.status === 'awaiting-gate');

      /* stage histogram: events per seat, used as the micro bar chart */
      const seats = ['principal', 'planner', 'coder', 'critic', 'reviewer'];
      const perSeat = seats.map((s) => events.filter((e) => e.actor === s).length);
      const seatMax = Math.max(1, ...perSeat);

      const nodeRows = PR_ORDER.map((n, i) => {
        const st = prNodeStatus(run, n.id, n.tier);
        return h(
          'div',
          { key: n.id, className: 'pr-node-row' + (st === 'running' ? ' on' : '') },
          h('span', { className: 'pr-node-dot ' + (st === 'running' ? 'run' : st === 'done' ? 'done' : st === 'error' ? 'err' : '') }),
          h('span', { className: 'pr-node-name' }, (lang === 'zh' ? n.zh : n.en)),
          h('span', { className: 'pr-node-state' }, st === 'running' ? 'RUN' : st === 'done' ? 'DONE' : st === 'error' ? 'ERR' : 'PEND'),
        );
      });

      return h(
        'div',
        { className: 'pr' },
        h(StyleTag),
        h(
          'div',
          {
            className: 'pr-overlay',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': 'Research workflow console',
            onMouseDown: (e) => {
              if (e.target === e.currentTarget) onClose();
            },
          },
          h(
            'div',
            { className: 'pr-frame' },
            /* header */
            h(
              'div',
              { className: 'pr-head' },
              h(
                'div',
                { className: 'pr-mark' },
                h('b', null, 'RESEARCH WORKFLOW'),
                h('span', null, 'MISSION CONTROL'),
              ),
              h(
                'div',
                { className: 'pr-head-meta' },
                h('span', null, 'RUN ', h('i', { className: 'pr-mono' }, run ? run.id : '—')),
                h('span', null, 'PHASE ', h('i', null, run ? phaseLabelOf(run.phase, lang) : '—')),
                h('span', null, 'ITER ', h('i', { className: 'pr-mono' }, run ? String(run.iteration || 0) + '/' + String((run.brief && run.brief.maxIterations) || '-') : '—')),
                h('span', null, 'ELAPSED ', h('i', { className: 'pr-mono' }, prElapsed(run))),
              ),
              h('span', { className: 'vl-nx-spacer', style: { flex: '1 1 auto' } }),
              h(
                'div',
                { className: 'pr-actions' },
                awaiting ? h('button', { className: 'pr-btn pr-btn-live', type: 'button', disabled: busy, onClick: () => act('approve') }, lang === 'zh' ? '确认' : 'APPROVE') : null,
                awaiting ? h('button', { className: 'pr-btn pr-btn-warn', type: 'button', disabled: busy, onClick: () => act('reject') }, lang === 'zh' ? '驳回' : 'REJECT') : null,
                run && (run.status === 'running' || run.status === 'awaiting-gate')
                  ? h('button', { className: 'pr-btn pr-btn-warn', type: 'button', disabled: busy, onClick: () => act('stop') }, lang === 'zh' ? '终止' : 'STOP')
                  : null,
                h('button', { className: 'pr-btn', type: 'button', onClick: onClose }, lang === 'zh' ? '关闭' : 'CLOSE'),
              ),
            ),

            /* body */
            h(
              'div',
              { className: 'pr-body' },
              /* left readouts */
              h(
                'div',
                { className: 'pr-col pr-left' },
                h(
                  'div',
                  { className: 'pr-block' },
                  h('div', { className: 'pr-cap' }, lang === 'zh' ? '当前阶段' : 'PHASE'),
                  h('div', { className: 'pr-hero' }, run ? phaseLabelOf(run.phase, lang) : '—'),
                  h('div', { className: 'pr-sub pr-mono' }, (run ? String(run.iteration || 0) : '0') + ' / ' + (run ? String((run.brief && run.brief.maxIterations) || '-') : '-') + '  ·  ' + (run ? statusLabel(run.status, lang) : '—')),
                ),
                h(
                  'div',
                  { className: 'pr-block' },
                  h('div', { className: 'pr-cap' }, lang === 'zh' ? '执行计数' : 'COUNTERS'),
                  h('div', { className: 'pr-kv' }, h('span', null, lang === 'zh' ? '轻量回合' : 'turns'), h('b', { className: 'pr-mono' }, String((run && run.counts && run.counts.turns) || 0))),
                  h('div', { className: 'pr-kv' }, h('span', null, lang === 'zh' ? '子 AGENT' : 'tasks'), h('b', { className: 'pr-mono' }, String((run && run.counts && run.counts.tasks) || 0))),
                  h('div', { className: 'pr-kv' }, h('span', null, lang === 'zh' ? '命令执行' : 'execs'), h('b', { className: 'pr-mono' }, String((run && run.counts && run.counts.execs) || 0))),
                  h('div', { className: 'pr-kv' }, h('span', null, lang === 'zh' ? '评分' : 'score'), h('b', { className: 'pr-mono' }, (last && last.review ? String(last.review.weightedScore) : '—') + ' /100')),
                ),
                h(
                  'div',
                  { className: 'pr-block' },
                  h('div', { className: 'pr-cap' }, lang === 'zh' ? '各席位活动' : 'SEAT ACTIVITY'),
                  h(
                    'div',
                    { className: 'pr-bars' },
                    perSeat.map((v, i) =>
                      h('i', { key: i, className: v === 0 ? '' : v >= seatMax ? 'hot' : 'on', style: { height: Math.max(6, Math.round((v / seatMax) * 100)) + '%' } }),
                    ),
                  ),
                  h(
                    'div',
                    { className: 'pr-sub pr-mono', style: { display: 'flex', justifyContent: 'space-between' } },
                    h('span', null, 'A'),
                    h('span', null, 'B'),
                    h('span', null, 'C'),
                    h('span', null, 'CRIT'),
                    h('span', null, 'D'),
                  ),
                ),
                awaiting
                  ? h(
                      'div',
                      { className: 'pr-block' },
                      h('div', { className: 'pr-cap' }, lang === 'zh' ? '待确认闸门' : 'GATE'),
                      h('div', { style: { fontSize: 10.5, color: '#eef2f7' } }, pickLocalized(run.gate.label, lang)),
                      h('textarea', {
                        className: 'pr-btn',
                        style: { width: '100%', minHeight: '44px', resize: 'vertical', marginTop: '4px', fontSize: 10, lineHeight: 1.5 },
                        placeholder: t(lang, 'notePlaceholder'),
                        value: note,
                        onChange: (e) => setNote(e.target.value),
                      }),
                      msg ? h('div', { className: 'pr-sub', style: { color: msg.kind === 'error' ? '#dfa6b4' : '#7fd8cf' } }, msg.text) : null,
                    )
                  : null,
              ),

              /* centre core */
              h(
                'div',
                { className: 'pr-col pr-center' },
                h(
                  'div',
                  { className: 'pr-center-meta' },
                  h('b', null, 'NEXUS / VIRTUAL LAB'),
                  h('span', null, lang === 'zh' ? '多智能体研究工作流' : 'CONCENTRIC RINGS · NODES · STREAMS'),
                ),
                h(
                  'div',
                  { className: 'pr-center-corner' },
                  h('span', null, stale ? (lang === 'zh' ? '连接中断' : 'DISCONNECTED') : lang === 'zh' ? '遥测在线' : 'TELEMETRY ONLINE'),
                  h('b', { className: 'pr-mono' }, (lang === 'zh' ? '节点 ' : 'NODES ') + String(PR_ORDER.length)),
                  h('span', { className: 'pr-mono' }, (lang === 'zh' ? '事件 ' : 'EVENTS ') + String(events.length)),
                ),
                h('div', { className: 'pr-stage' }, h(PrCore, { run, lang, progress, dense: true })),
              ),

              /* right: queue + log */
              h(
                'div',
                { className: 'pr-col pr-right' },
                h('div', { className: 'pr-block', style: { paddingBottom: 0, borderBottom: 0 } }, h('div', { className: 'pr-cap' }, lang === 'zh' ? '任务队列' : 'TASK QUEUE')),
                h('div', { className: 'pr-nodes' }, nodeRows),
                h('div', {className:'pr-console-outputs'}, PR_ORDER.map(n => {
                  const output=n.id==='R'?run?.report:events.filter(e=>e.actor===n.tier).slice(-1)[0]?.text;
                  return h('details',{key:n.id,className:'pr-output'},
                    h('summary',null,lang==='zh'?n.zh:n.en),
                    h('pre',null,output?(typeof output==='string'?output:JSON.stringify(output,null,2)):(lang==='zh'?'尚无输出':'No output yet')));
                })),

                h(
                  'div',
                  { className: 'pr-block', style: { flex: '1 1 auto', overflow: 'hidden' } },
                  h('div', { className: 'pr-cap' }, lang === 'zh' ? '运行日志' : 'RUN LOG'),
                  h(
                    'div',
                    { className: 'pr-log' },
                    events.slice(-9).map((e) =>
                      h(
                        'div',
                        { key: e.seq, className: e.kind === 'error' ? 'err' : e.kind === 'gate' ? 'gate' : '' },
                        h('b', { className: 'pr-mono' }, ACTOR_LABEL[e.actor] || e.actor),
                        h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, e.text.slice(0, 110)),
                      ),
                    ),
                  ),
                ),
              ),
            ),

            /* footer */
            h(
              'div',
              { className: 'pr-foot' },
              h('b', null, run ? phaseLabelOf(run.phase, lang) : '—'),
              h('span', { style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis' } }, events.length ? events[events.length - 1].text.slice(0, 120) : '—'),
              h('span', { className: 'pr-mono' }, run ? run.id : '—'),
            ),
          ),
        ),
      );
    }

    /** Compact rendition for the right sidebar tab. */
    function InstrumentPane(props) {
      const lang = useMemo(detectLang, []);
      const [consoleOpen, setConsoleOpen] = useState(false);
      const { run } = useResearchState(props && props.sessionId);
      const events = (run && run.events) || [];
      const last = run && run.iterations && run.iterations.length ? run.iterations[run.iterations.length - 1] : null;
      const progress = prPhaseStep(run);

      if (!run) {
        return h(
          'div',
          { className: 'pr pr-pane' },
          h(StyleTag),
          h('div', { className: 'pr-pane-head' }, h('b', null, 'RESEARCH WORKFLOW')),
          h('div', { className: 'pr-block' }, h('div', { className: 'pr-sub' }, t(lang, 'noRun'))),
        );
      }

      return h(
        'div',
        { className: 'pr pr-pane' },
        h(StyleTag),
        h(
          'div',
          { className: 'pr-pane-head' },
          h('b', null, 'RESEARCH WORKFLOW'),
          h('span', { style: { flex: '1 1 auto' } }),
          h('span', { className: 'pr-sub pr-mono' }, (run.status === 'running' || run.status === 'awaiting-gate') ? '● LIVE' : '○ IDLE'),
          h(
            'button',
            { className: 'pr-btn', type: 'button', style: { padding: '2px 7px', fontSize: 9, letterSpacing: '.1em' }, onClick: () => setConsoleOpen(true) },
            lang === 'zh' ? '控制台' : 'CONSOLE',
          ),
          consoleOpen ? h(InstrumentConsole, { sessionId: props && props.sessionId, lang, onClose: () => setConsoleOpen(false) }) : null,
        ),
        h(
          'div',
          { className: 'pr-pane-stage' },
          h(PrCore, { run, lang, progress, dense: false }),
        ),
        h(
          'div',
          { className: 'pr-block' },
          h('div', { className: 'pr-hero', style: { fontSize: 14 } }, phaseLabelOf(run.phase, lang)),
          h('div', { className: 'pr-sub pr-mono' }, (lang === 'zh' ? '轮次 ' : 'ITER ') + String(run.iteration || 0) + '/' + String((run.brief && run.brief.maxIterations) || '-') + '   ·   ' + prElapsed(run)),
        ),
        h(
          'div',
          { className: 'pr-block' },
          h('div', { className: 'pr-cap' }, lang === 'zh' ? '任务队列' : 'TASK QUEUE'),
          PR_ORDER.map((n) => {
            const st = prNodeStatus(run, n.id, n.tier);
            return h(
              'div',
              { key: n.id, className: 'pr-node-row' + (st === 'running' ? ' on' : ''), style: { padding: '2px 0' } },
              h('span', { className: 'pr-node-dot ' + (st === 'running' ? 'run' : st === 'done' ? 'done' : '') }),
              h('span', { className: 'pr-node-name' }, lang === 'zh' ? n.zh : n.en),
              h('span', { className: 'pr-node-state' }, st === 'running' ? 'RUN' : st === 'done' ? 'DONE' : 'PEND'),
            );
          }),
        ),
        h(
          'div',
          { className: 'pr-block' },
          h('div', { className: 'pr-kv' }, h('span', null, lang === 'zh' ? '评分' : 'score'), h('b', { className: 'pr-mono' }, (last && last.review ? String(last.review.weightedScore) : '—') + ' /100')),
          h('div', { className: 'pr-kv' }, h('span', null, lang === 'zh' ? '轻量/子AGENT/命令' : 'turns/tasks/exec'), h('b', { className: 'pr-mono' }, ((run.counts && run.counts.turns) || 0) + '/' + ((run.counts && run.counts.tasks) || 0) + '/' + ((run.counts && run.counts.execs) || 0))),
        ),
        PR_ORDER.map(n => {
          const output = n.id === 'R' ? run.report : events.filter(e=>e.actor===n.tier).slice(-1)[0]?.text;
          return h('details',{key:n.id,className:'pr-output'},
            h('summary',null,lang==='zh'?n.zh:n.en),
            h('pre',null,output ? (typeof output==='string'?output:JSON.stringify(output,null,2)) : (lang==='zh'?'尚无输出':'No output yet')));
        }),
        h(
          'div',
          { className: 'pr-block', style: { flex: '1 1 auto', overflow: 'hidden' } },
          h('div', { className: 'pr-cap' }, lang === 'zh' ? '运行日志' : 'RUN LOG'),
          h(
            'div',
            { className: 'pr-log' },
            events.slice(-8).map((e) =>
              h(
                'div',
                { key: e.seq, className: e.kind === 'error' ? 'err' : e.kind === 'gate' ? 'gate' : '' },
                h('b', { className: 'pr-mono' }, ACTOR_LABEL[e.actor] || e.actor),
                h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, e.text.slice(0, 70)),
              ),
            ),
          ),
        ),
      );
    }

    /* ---------------------------------------------------------------- */
    /* registration                                                      */
    /* ---------------------------------------------------------------- */

    /* `id` is both the tab type identity and the body slot key; `kind` is the
       name `openTab` takes. The right sidebar registers tab types through
       `ctx.sidebarRightTabs` (metadata) plus the keyed `sidebar.right.pane.tab`
       slot (body), and opens them with `ctx.sidebarRight.openTab`. */
    const LAB_KIND = 'virtual-lab';
    const LAB_ID = 'dsh-plugin-virtual-lab';

    /** Set during `apply`; lets UI outside the tab open the right sidebar. */
    let openLabTab = null;
    /** Guards the once-per-page-load auto-open. */
    let autoOpenDone = false;
    /** Temporary: render the console in the frame overlay for inspection. */
    const PR_DEBUG_OVERLAY = false;

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        openLabTab = () => {
          try {
            ctx.sidebarRight.openTab(LAB_KIND);
          } catch {
            /* the fallback overlay still works if the right bar is unavailable */
          }
        };

        /* stage one: declare the tab type */
        ctx.effect(() =>
          ctx.sidebarRightTabs.register({
            id: LAB_ID,
            kind: LAB_KIND,
            keepMounted: true,
            title: () => 'WORKFLOW',
            guide: [
              {
                id: 'open',
                order: 40,
                title: () => '虚拟 AI 研究所',
                description: () => '打开研究工作流控制台',
              },
            ],
          }),
        );

        /* stage two: mount the body under the same key */
        ctx.effect(() =>
          ctx.slots.inject('sidebar.right.pane.tab', () =>
            ctx.slots.register({ name: 'sidebar.right.pane.tab', key: LAB_ID }, InstrumentPane),
          ),
        );

        /* the compact NEXUS readout at the tool call */
        ctx.slots.inject('tool.call.toolview', () =>
          ctx.slots.register({ name: 'tool.call.toolview', key: 'virtual_lab' }, NexusInline),
        );

        /* Temporary verification surface: renders the horizontal console in the
           frame-wide overlay so it can be inspected without a click. */
        if (PR_DEBUG_OVERLAY) {
          ctx.slots.inject('shell.overlay', () =>
            ctx.slots.register({ name: 'shell.overlay', id: 'virtual-lab-console', order: 60 }, function PrDebugOverlay(props) {
              const lang = useMemo(detectLang, []);
              return h(InstrumentConsole, { sessionId: props && props.sessionId, lang, onClose: () => {} });
            }),
          );
        }

        /* Bring the console into view once per page load when a run is live, so
           the workflow is discoverable without hunting for a button. The right
           bar may not be ready at first paint, so retry a few times. */
        if (!autoOpenDone) {
          const timers = [];
          [2200, 6000, 12000].forEach((delay) => {
            timers.push(
              setTimeout(async () => {
                if (autoOpenDone) return;
                try {
                  const data = await getJson('/state');
                  const run = data && data.run;
                  if (run) {
                    openLabTab();
                    autoOpenDone = true;
                  }
                } catch {
                  /* leave it to the manual entry points */
                }
              }, delay),
            );
          });
          ctx.effect(() => () => timers.forEach((t) => clearTimeout(t)));
        }
      },
      NexusInline,
      NexusHud,
      NexusPane,
    };
  },
});
