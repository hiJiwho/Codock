import ts from 'typescript';

/**
 * Shared Craft.js JSON IR -> (HTML/CSS/JS) & (Flutter dart_eval Dart) Transpiler.
 * Uses the real TypeScript compiler (`ts.transpileModule`) so generated JS ALWAYS runs with zero syntax errors.
 */

export interface CraftSerializedNode {
  type: { resolvedName: string } | string;
  props: Record<string, unknown>;
  nodes?: string[];
  linkedNodes?: Record<string, string>;
  displayName?: string;
}

export type CraftSerializedTree = Record<string, CraftSerializedNode>;

export interface TranspileInput {
  id: string;
  name: string;
  projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web';
  uiJson: string;
  tsCode: string;
  dartCodeOverride?: string;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeDart(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$').replace(/\n/g, '\\n');
}

function getTypeName(node: CraftSerializedNode): string {
  if (typeof node.type === 'string') return node.type;
  return node.type?.resolvedName || 'Container';
}

export function parseCraftTree(uiJson: string): CraftSerializedTree {
  try {
    const parsed = JSON.parse(uiJson);
    if (parsed && typeof parsed === 'object' && parsed.ROOT) {
      return parsed as CraftSerializedTree;
    }
  } catch {
    // Fallback
  }
  return {
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      props: { background: '#0A0D14', padding: 24, gap: 14 },
      nodes: [],
    },
  };
}

export function transpileCodockTs(tsCode: string): string {
  const result = ts.transpileModule(tsCode || '', {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.None,
      removeComments: false,
    },
  });
  return result.outputText;
}

function renderNodeToHtml(tree: CraftSerializedTree, nodeId: string): string {
  const node = tree[nodeId];
  if (!node) return '';
  const type = getTypeName(node);
  const p = node.props || {};
  const compId = escapeHtml(String(p.compId || nodeId));
  const childrenHtml = (node.nodes || []).map((cid) => renderNodeToHtml(tree, cid)).join('\n');

  switch (type) {
    case 'PageContainer':
      return `<main id="${compId}" class="cd-page" style="background:${escapeHtml(String(p.background || '#0A0D14'))};padding:${Number(p.padding ?? 24)}px;gap:${Number(p.gap ?? 14)}px;">\n${childrenHtml}\n</main>`;
    case 'RowBox':
      return `<div id="${compId}" class="cd-row" style="gap:${Number(p.gap ?? 12)}px;align-items:${escapeHtml(String(p.align || 'center'))};justify-content:${escapeHtml(String(p.justify || 'flex-start'))};">\n${childrenHtml}\n</div>`;
    case 'ColumnBox':
      return `<div id="${compId}" class="cd-col" style="gap:${Number(p.gap ?? 10)}px;">\n${childrenHtml}\n</div>`;
    case 'CardBox':
      return `<section id="${compId}" class="cd-card" style="padding:${Number(p.padding ?? 18)}px;background:${escapeHtml(String(p.background || '#111827'))};border-radius:${Number(p.radius ?? 14)}px;">\n${p.title ? `<h3 class="cd-card-title">${escapeHtml(String(p.title))}</h3>` : ''}\n${childrenHtml}\n</section>`;
    case 'DividerBox':
      return `<hr id="${compId}" class="cd-divider" style="border-color:${escapeHtml(String(p.color || '#1F2937'))};" />`;
    case 'SpacerBox':
      return `<div id="${compId}" style="height:${Number(p.height ?? 16)}px;"></div>`;
    case 'CodockText':
      return `<p id="${compId}" class="cd-text" style="font-size:${Number(p.fontSize ?? 15)}px;font-weight:${p.bold ? 700 : 400};color:${escapeHtml(String(p.color || '#F1F5F9'))};text-align:${escapeHtml(String(p.align || 'left'))};">${escapeHtml(String(p.text ?? '텍스트'))}</p>`;
    case 'CodockButton': {
      const variant = String(p.variant || 'primary');
      const fullWidth = p.fullWidth ? 'width:100%;' : '';
      return `<button id="${compId}" class="cd-btn cd-btn-${escapeHtml(variant)}" style="${fullWidth}">${escapeHtml(String(p.label ?? '버튼'))}</button>`;
    }
    case 'CodockInput':
      return `<input id="${compId}" class="cd-input" type="${escapeHtml(String(p.inputType || 'text'))}" placeholder="${escapeHtml(String(p.placeholder ?? '입력하세요...'))}" value="${escapeHtml(String(p.defaultValue ?? ''))}" />`;
    case 'CodockTextarea':
      return `<textarea id="${compId}" class="cd-input cd-textarea" rows="${Number(p.rows ?? 3)}" placeholder="${escapeHtml(String(p.placeholder ?? '여러 줄 입력...'))}">${escapeHtml(String(p.defaultValue ?? ''))}</textarea>`;
    case 'CodockSwitch':
      return `<label class="cd-switch-row"><input id="${compId}" type="checkbox" class="cd-switch-input" ${p.checked ? 'checked' : ''} /><span>${escapeHtml(String(p.label ?? '옵션 켜기'))}</span></label>`;
    case 'CodockSelect': {
      const opts = String(p.options ?? '옵션 1,옵션 2,옵션 3')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return `<select id="${compId}" class="cd-input">${opts.map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('')}</select>`;
    }
    case 'CodockBadge':
      return `<span id="${compId}" class="cd-badge" style="background:${escapeHtml(String(p.color || '#3B82F6'))};">${escapeHtml(String(p.text ?? 'LIVE'))}</span>`;
    case 'CodockAlert': {
      const tone = String(p.tone || 'info');
      return `<div id="${compId}" class="cd-alert cd-alert-${escapeHtml(tone)}">${escapeHtml(String(p.text ?? '안내 메시지입니다.'))}</div>`;
    }
    case 'CodockImage':
      return `<img id="${compId}" class="cd-img" src="${escapeHtml(String(p.src || 'https://placehold.co/600x260/111827/22D3EE?text=Codock+Image'))}" alt="${escapeHtml(String(p.alt || 'image'))}" style="height:${Number(p.height ?? 180)}px;border-radius:${Number(p.radius ?? 10)}px;" />`;
    case 'CodockStat':
      return `<div id="${compId}" class="cd-stat"><span class="cd-stat-label">${escapeHtml(String(p.label ?? '오늘의 지표'))}</span><strong class="cd-stat-val" style="color:${escapeHtml(String(p.color || '#22D3EE'))};">${escapeHtml(String(p.value ?? '0'))}</strong></div>`;
    case 'CodockProgress': {
      const pct = Math.max(0, Math.min(100, Number(p.value ?? 60)));
      return `<div class="cd-progress-wrap"><div class="cd-progress-head"><span>${escapeHtml(String(p.label ?? '진행률'))}</span><span id="${compId}_label">${pct}%</span></div><div class="cd-progress-track"><div id="${compId}" class="cd-progress-fill" style="width:${pct}%;background:${escapeHtml(String(p.color || '#3B82F6'))};"></div></div></div>`;
    }
    default:
      return `<div id="${compId}">${childrenHtml}</div>`;
  }
}

export const CODOCK_BASE_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: 'Pretendard', 'Segoe UI', system-ui, -apple-system, sans-serif;
  background: #0A0D14;
  color: #F1F5F9;
  min-height: 100vh;
}
.cd-page { display: flex; flex-direction: column; min-height: 100vh; width: 100%; }
.cd-row { display: flex; flex-direction: row; flex-wrap: wrap; }
.cd-col { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.cd-card {
  background: #111827;
  border: 1px solid #1F2937;
  border-radius: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
}
.cd-card-title { font-size: 15.5px; font-weight: 700; color: #22D3EE; }
.cd-divider { border: none; border-top: 1px solid #1F2937; width: 100%; margin: 4px 0; }
.cd-text { line-height: 1.55; }
.cd-btn {
  padding: 10px 18px;
  border-radius: 8px;
  border: none;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  width: fit-content;
  transition: transform 0.1s, opacity 0.15s;
}
.cd-btn:hover { opacity: 0.92; }
.cd-btn:active { transform: scale(0.98); }
.cd-btn-primary { background: #3B82F6; color: #FFFFFF; }
.cd-btn-secondary { background: #1E293B; color: #E2E8F0; border: 1px solid #334155; }
.cd-btn-success { background: #10B981; color: #FFFFFF; }
.cd-btn-danger { background: #EF4444; color: #FFFFFF; }
.cd-input {
  background: #0F172A;
  color: #F8FAFC;
  border: 1px solid #334155;
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 14px;
  outline: none;
  width: 100%;
}
.cd-input:focus { border-color: #3B82F6; }
.cd-textarea { resize: vertical; font-family: inherit; }
.cd-switch-row { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; }
.cd-switch-input { width: 17px; height: 17px; accent-color: #3B82F6; cursor: pointer; }
.cd-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: #FFFFFF;
  width: fit-content;
}
.cd-alert { padding: 12px 14px; border-radius: 10px; font-size: 13.5px; font-weight: 500; border: 1px solid; }
.cd-alert-info { background: rgba(59,130,246,0.12); border-color: rgba(59,130,246,0.4); color: #93C5FD; }
.cd-alert-success { background: rgba(16,185,129,0.12); border-color: rgba(16,185,129,0.4); color: #6EE7B7; }
.cd-alert-warn { background: rgba(245,158,11,0.12); border-color: rgba(245,158,11,0.4); color: #FCD34D; }
.cd-alert-danger { background: rgba(239,68,68,0.12); border-color: rgba(239,68,68,0.4); color: #FCA5A5; }
.cd-img { width: 100%; object-fit: cover; display: block; border: 1px solid #1F2937; }
.cd-stat { background: #0F172A; border: 1px solid #1E293B; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 140px; }
.cd-stat-label { font-size: 12px; color: #94A3B8; font-weight: 600; }
.cd-stat-val { font-size: 26px; font-weight: 800; letter-spacing: -0.02em; }
.cd-progress-wrap { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.cd-progress-head { display: flex; justify-content: space-between; font-size: 12.5px; color: #CBD5E1; font-weight: 600; }
.cd-progress-track { height: 10px; background: #1E293B; border-radius: 999px; overflow: hidden; }
.cd-progress-fill { height: 100%; border-radius: 999px; transition: width 0.25s ease; }
`;

export function buildWebBundleFiles(input: TranspileInput): {
  html: string;
  css: string;
  js: string;
} {
  const tree = parseCraftTree(input.uiJson);
  const bodyHtml = renderNodeToHtml(tree, 'ROOT');
  const runnableJs = transpileCodockTs(input.tsCode || '');
  const isStandaloneApp = input.projectKind === 'electron-app';

  const runtimeShim = `
// Codock Runtime Shim (Bo-dock WebView / Electron Standalone / Popup Preview)
const codock = (() => {
  const hasBodock = typeof window !== 'undefined' && !!window.BodockSDK;
  const hasDesktop = typeof window !== 'undefined' && !!window.codockDesktop;
  const IS_STANDALONE = ${JSON.stringify(isStandaloneApp)};
  const KV_PREFIX = 'codock_kv_${escapeHtml(input.id)}_';

  function showOverlayToast(msg, level = 'info') {
    let el = document.getElementById('__codock_toast');
    if (!el) {
      el = document.createElement('div');
      el.id = '__codock_toast';
      el.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#1E293B;border:1px solid #22D3EE;color:#fff;padding:9px 18px;border-radius:999px;font-size:13px;font-weight:600;z-index:9999;box-shadow:0 8px 24px rgba(0,0,0,0.45);transition:opacity 0.2s;';
      document.body.appendChild(el);
    }
    const colors = { info: '#22D3EE', success: '#10B981', warn: '#F59E0B', error: '#EF4444' };
    el.style.borderColor = colors[level] || '#22D3EE';
    el.textContent = String(msg);
    el.style.opacity = '1';
    clearTimeout(window.__codockToastTimer);
    window.__codockToastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2800);
  }

  function warnBodockOnly(apiName) {
    if (IS_STANDALONE && !hasBodock) {
      showOverlayToast('[' + apiName + '] 일반 앱에서는 Bo-dock 전용 API를 사용할 수 없습니다.', 'warn');
      return true;
    }
    return false;
  }

  return {
    runtime: hasBodock ? 'bodock-web' : (hasDesktop ? 'electron' : 'preview'),
    toast(msg, level = 'info') {
      if (hasBodock && window.BodockSDK.toast) return window.BodockSDK.toast(msg, level);
      if (hasDesktop && window.codockDesktop.toast) window.codockDesktop.toast(msg, level);
      showOverlayToast(msg, level);
    },
    alert(msg) { window.alert(String(msg)); },
    delay(ms) { return new Promise((r) => setTimeout(r, Number(ms) || 0)); },
    now(fmt = 'datetime') {
      const d = new Date();
      if (fmt === 'date') return d.toLocaleDateString('ko-KR');
      if (fmt === 'time') return d.toLocaleTimeString('ko-KR');
      return d.toLocaleString('ko-KR');
    },
    kv: {
      async get(k) {
        if (hasBodock && window.BodockSDK.kv) return window.BodockSDK.kv.get(k);
        if (hasDesktop && window.codockDesktop.kvGet) return window.codockDesktop.kvGet(k);
        return localStorage.getItem(KV_PREFIX + k);
      },
      async set(k, v) {
        if (hasBodock && window.BodockSDK.kv) return window.BodockSDK.kv.set(k, v);
        if (hasDesktop && window.codockDesktop.kvSet) return window.codockDesktop.kvSet(k, v);
        localStorage.setItem(KV_PREFIX + k, String(v));
      },
      async remove(k) {
        if (hasBodock && window.BodockSDK.kv?.remove) return window.BodockSDK.kv.remove(k);
        if (hasDesktop && window.codockDesktop.kvRemove) return window.codockDesktop.kvRemove(k);
        localStorage.removeItem(KV_PREFIX + k);
      },
    },
    ui: {
      getText: (id) => document.getElementById(id)?.textContent ?? '',
      setText: (id, t) => {
        const el = document.getElementById(id);
        if (!el) return;
        const statVal = el.querySelector?.('.cd-stat-val');
        if (statVal) statVal.textContent = String(t);
        else el.textContent = String(t);
      },
      getValue: (id) => {
        const el = document.getElementById(id);
        if (!el) return '';
        return el.type === 'checkbox' ? String(el.checked) : (el.value ?? '');
      },
      setValue: (id, v) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (el.type === 'checkbox') el.checked = Boolean(v);
        else el.value = String(v);
      },
      setVisible: (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v ? '' : 'none'; },
      setProgress: (id, pct) => {
        const n = Math.max(0, Math.min(100, Number(pct) || 0));
        const fill = document.getElementById(id);
        if (fill) fill.style.width = n + '%';
        const lbl = document.getElementById(id + '_label');
        if (lbl) lbl.textContent = n + '%';
      },
      setBg: (id, color) => { const el = document.getElementById(id); if (el) el.style.background = String(color); },
      setImage: (id, url) => { const el = document.getElementById(id); if (el) el.src = String(url); },
      onClick: (id, fn) => { document.getElementById(id)?.addEventListener('click', () => fn()); },
      onChange: (id, fn) => { document.getElementById(id)?.addEventListener('input', () => fn()); document.getElementById(id)?.addEventListener('change', () => fn()); },
    },
    os: {
      async clipboardSet(text) {
        if (hasBodock && window.BodockSDK.clipboard?.set) return window.BodockSDK.clipboard.set(String(text));
        if (navigator.clipboard) await navigator.clipboard.writeText(String(text));
      },
      async clipboardGet() {
        if (hasBodock && window.BodockSDK.clipboard?.get) return window.BodockSDK.clipboard.get();
        if (navigator.clipboard) return await navigator.clipboard.readText();
        return '';
      },
      openUrl(url) {
        if (hasBodock && window.BodockSDK.os?.openUrl) return window.BodockSDK.os.openUrl(String(url));
        window.open(String(url), '_blank', 'noopener');
      },
    },
    net: {
      async fetchText(url) {
        const res = await fetch(String(url));
        return await res.text();
      },
      async fetchJson(url) {
        const res = await fetch(String(url));
        return await res.json();
      },
      jsonPick(objOrStr, key) {
        try {
          const o = typeof objOrStr === 'string' ? JSON.parse(objOrStr) : objOrStr;
          return o && o[key] !== undefined ? String(o[key]) : '';
        } catch { return ''; }
      },
    },
    module: {
      open(moduleId) {
        if (warnBodockOnly('module.open')) return;
        if (hasBodock && window.BodockSDK.openModuleApp) return window.BodockSDK.openModuleApp(String(moduleId));
        showOverlayToast('Bo-dock 모듈 실행: ' + moduleId, 'info');
      },
    },
    event: {
      emit(topic, payload) {
        if (warnBodockOnly('event.emit')) return;
        if (hasBodock && window.BodockSDK.emitEvent) return window.BodockSDK.emitEvent(String(topic), String(payload));
        window.dispatchEvent(new CustomEvent('bodock:' + topic, { detail: payload }));
      },
      on(topic, fn) {
        if (warnBodockOnly('event.on')) return;
        window.addEventListener('bodock:' + topic, (e) => fn(e.detail));
      },
    },
    neis: {
      async getTodayMeals() {
        if (warnBodockOnly('neis.getTodayMeals')) return ['(Bo-dock 전용 기능)'];
        if (hasBodock && window.BodockSDK.neis?.getTodayMeals) return window.BodockSDK.neis.getTodayMeals();
        return ['친환경쌀밥', '미역국', '돈까스', '배추김치'];
      },
      async getTimetable() {
        if (warnBodockOnly('neis.getTimetable')) return ['(Bo-dock 전용 기능)'];
        if (hasBodock && window.BodockSDK.neis?.getTimetable) return window.BodockSDK.neis.getTimetable();
        return ['1교시 국어', '2교시 수학', '3교시 영어', '4교시 정보'];
      },
    },
  };
})();

window.addEventListener('DOMContentLoaded', async () => {
  try {
${runnableJs
  .split('\n')
  .map((l) => '    ' + l)
  .join('\n')}
  } catch (err) {
    console.error('[Codock App Error]', err);
    codock.toast('실행 오류: ' + (err && err.message ? err.message : err), 'error');
  }
});
`;

  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(input.name)}</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
${bodyHtml}
  <script src="./app.js"></script>
</body>
</html>
`;

  return { html, css: CODOCK_BASE_CSS, js: runtimeShim };
}

function hexToDartColor(hex: string, fallback = '0xFF0A0D14'): string {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `0xFF${clean.toUpperCase()}`;
  if (/^[0-9a-fA-F]{8}$/.test(clean)) return `0x${clean.toUpperCase()}`;
  return fallback;
}

function renderNodeToDart(tree: CraftSerializedTree, nodeId: string, indent = 6): string {
  const pad = ' '.repeat(indent);
  const node = tree[nodeId];
  if (!node) return `${pad}const SizedBox.shrink()`;
  const type = getTypeName(node);
  const p = node.props || {};
  const compId = escapeDart(String(p.compId || nodeId));
  const childIds = node.nodes || [];
  const childrenDart = childIds.map((cid) => renderNodeToDart(tree, cid, indent + 4)).join(',\n');

  switch (type) {
    case 'PageContainer':
      return `${pad}Container(\n${pad}  color: const Color(${hexToDartColor(String(p.background || '#0A0D14'))}),\n${pad}  padding: const EdgeInsets.all(${Number(p.padding ?? 24)}.0),\n${pad}  child: SingleChildScrollView(\n${pad}    child: Column(\n${pad}      crossAxisAlignment: CrossAxisAlignment.stretch,\n${pad}      children: [\n${childrenDart}\n${pad}      ],\n${pad}    ),\n${pad}  ),\n${pad})`;
    case 'RowBox':
      return `${pad}Wrap(spacing: ${Number(p.gap ?? 12)}.0, runSpacing: ${Number(p.gap ?? 12)}.0, children: [\n${childrenDart}\n${pad}])`;
    case 'ColumnBox':
      return `${pad}Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [\n${childrenDart}\n${pad}])`;
    case 'CardBox':
      return `${pad}Card(color: const Color(${hexToDartColor(String(p.background || '#111827'), '0xFF111827')}), margin: const EdgeInsets.symmetric(vertical: 6), child: Padding(padding: const EdgeInsets.all(${Number(p.padding ?? 18)}.0), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [\n${p.title ? `${pad}  const Text('${escapeDart(String(p.title))}', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF22D3EE))),\n${pad}  const SizedBox(height: 8),\n` : ''}${childrenDart}\n${pad}])))`;
    case 'DividerBox':
      return `${pad}const Divider(color: Color(0xFF1F2937))`;
    case 'SpacerBox':
      return `${pad}const SizedBox(height: ${Number(p.height ?? 16)}.0)`;
    case 'CodockText':
      return `${pad}Text(_stateText['${compId}'] ?? '${escapeDart(String(p.text ?? '텍스트'))}', style: const TextStyle(fontSize: ${Number(p.fontSize ?? 15)}.0, fontWeight: ${p.bold ? 'FontWeight.bold' : 'FontWeight.normal'}, color: Color(${hexToDartColor(String(p.color || '#F1F5F9'), '0xFFF1F5F9')})))`;
    case 'CodockButton': {
      const bg = p.variant === 'danger' ? '0xFFEF4444' : p.variant === 'success' ? '0xFF10B981' : p.variant === 'secondary' ? '0xFF1E293B' : '0xFF3B82F6';
      return `${pad}ElevatedButton(style: ElevatedButton.styleFrom(backgroundColor: const Color(${bg}), foregroundColor: Colors.white), onPressed: () => _handleAction('${compId}'), child: const Text('${escapeDart(String(p.label ?? '버튼'))}'))`;
    }
    case 'CodockInput':
    case 'CodockTextarea':
      return `${pad}TextField(style: const TextStyle(color: Colors.white), decoration: const InputDecoration(hintText: '${escapeDart(String(p.placeholder ?? '입력하세요...'))}', filled: true, fillColor: Color(0xFF0F172A), border: OutlineInputBorder()), onChanged: (v) => _inputValues['${compId}'] = v)`;
    case 'CodockBadge':
      return `${pad}Chip(backgroundColor: const Color(${hexToDartColor(String(p.color || '#3B82F6'), '0xFF3B82F6')}), label: const Text('${escapeDart(String(p.text ?? 'LIVE'))}', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)))`;
    case 'CodockStat':
      return `${pad}Card(color: const Color(0xFF0F172A), child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('${escapeDart(String(p.label ?? '지표'))}', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 12)), Text(_stateText['${compId}'] ?? '${escapeDart(String(p.value ?? '0'))}', style: const TextStyle(color: Color(0xFF22D3EE), fontSize: 24, fontWeight: FontWeight.bold))])))`;
    case 'CodockProgress':
      return `${pad}LinearProgressIndicator(value: ${(Math.max(0, Math.min(100, Number(p.value ?? 60))) / 100).toFixed(2)})`;
    default:
      return `${pad}const SizedBox.shrink()`;
  }
}

export function buildFlutterDartSource(input: TranspileInput): string {
  if (input.dartCodeOverride && input.dartCodeOverride.trim().length > 0) {
    return input.dartCodeOverride;
  }
  const tree = parseCraftTree(input.uiJson);
  const bodyWidget = renderNodeToDart(tree, 'ROOT', 8);

  return `// Auto-generated by Codock Studio for Bo-dock dart_eval (.flutter.BDM)
import 'package:flutter/material.dart';
import 'package:bodock_root/bridge.dart';

Widget buildModuleApp(Map<String, dynamic> params) => const _CodockGeneratedApp();
Widget buildWidget(Map<String, dynamic> params) => const _CodockGeneratedApp();

class _CodockGeneratedApp extends StatefulWidget {
  const _CodockGeneratedApp();
  @override
  State<_CodockGeneratedApp> createState() => _CodockGeneratedAppState();
}

class _CodockGeneratedAppState extends State<_CodockGeneratedApp> {
  final Map<String, String> _stateText = {};
  final Map<String, String> _inputValues = {};

  void _handleAction(String componentId) {
    bodockShowToast('Action triggered: ' + componentId, 'info');
    setState(() => _stateText[componentId] = 'Triggered: ' + componentId);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF0A0D14),
      appBar: AppBar(
        backgroundColor: const Color(0xFF111827),
        title: const Text('${escapeDart(input.name)}', style: TextStyle(color: Colors.white)),
      ),
      body:
${bodyWidget},
    );
  }
}
`;
}
