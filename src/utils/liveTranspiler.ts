/**
 * Client-side Craft.js JSON -> Live Preview HTML & Flutter dart_eval preview transpiler.
 * Keeps the Studio's Live Preview and `main.dart` tab synced in real time without IPC lag.
 */

interface CraftNode {
  type: { resolvedName: string } | string;
  props: Record<string, unknown>;
  nodes?: string[];
}

type CraftTree = Record<string, CraftNode>;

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

function getType(node: CraftNode): string {
  return typeof node.type === 'string' ? node.type : node.type?.resolvedName || 'Container';
}

function parseTree(uiJson: string): CraftTree {
  try {
    const parsed = JSON.parse(uiJson);
    if (parsed && typeof parsed === 'object' && parsed.ROOT) return parsed as CraftTree;
  } catch {
    // ignore
  }
  return {
    ROOT: { type: { resolvedName: 'PageContainer' }, props: { background: '#0A0D14', padding: 20, gap: 12 }, nodes: [] },
  };
}

function renderHtmlNode(tree: CraftTree, nodeId: string): string {
  const node = tree[nodeId];
  if (!node) return '';
  const type = getType(node);
  const p = node.props || {};
  const compId = escapeHtml(String(p.compId || nodeId));
  const children = (node.nodes || []).map((id) => renderHtmlNode(tree, id)).join('\n');

  switch (type) {
    case 'PageContainer':
      return `<main id="${compId}" class="cd-page" style="background:${escapeHtml(String(p.background || '#0A0D14'))};padding:${Number(p.padding ?? 20)}px;gap:${Number(p.gap ?? 12)}px;">${children}</main>`;
    case 'RowBox':
      return `<div id="${compId}" class="cd-row" style="gap:${Number(p.gap ?? 12)}px;align-items:${escapeHtml(String(p.align || 'center'))};justify-content:${escapeHtml(String(p.justify || 'flex-start'))};">${children}</div>`;
    case 'ColumnBox':
      return `<div id="${compId}" class="cd-col" style="gap:${Number(p.gap ?? 10)}px;">${children}</div>`;
    case 'CardBox':
      return `<section id="${compId}" class="cd-card" style="padding:${Number(p.padding ?? 18)}px;background:${escapeHtml(String(p.background || '#111827'))};border-radius:${Number(p.radius ?? 14)}px;">${p.title ? `<h3 class="cd-card-title">${escapeHtml(String(p.title))}</h3>` : ''}${children}</section>`;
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
    case 'FreeCanvas':
      return `<div id="${compId}" class="cd-free-board" style="position:relative;width:100%;height:${Number(p.height ?? 360)}px;background:${escapeHtml(String(p.background || '#0B1220'))};border-radius:${Number(p.radius ?? 14)}px;overflow:hidden;">${children}</div>`;
    case 'FreeItem': {
      const tag = p.kind === 'button' ? 'button' : 'div';
      const bg = p.kind === 'button' ? '#3B82F6' : p.kind === 'text' ? 'transparent' : String(p.background || '#1E293B');
      const justify = p.kind === 'text' ? 'flex-start' : 'center';
      const cursor = p.kind === 'button' ? 'cursor:pointer;' : '';
      return `<${tag} id="${compId}" style="position:absolute;left:${Number(p.x ?? 0)}px;top:${Number(p.y ?? 0)}px;width:${Number(p.width ?? 180)}px;height:${Number(p.height ?? 56)}px;background:${escapeHtml(bg)};color:${escapeHtml(String(p.color || '#F8FAFC'))};font-size:${Number(p.fontSize ?? 14)}px;font-weight:${p.kind === 'button' ? 700 : 500};border-radius:${Number(p.radius ?? 10)}px;border:none;display:flex;align-items:center;justify-content:${justify};padding:6px 12px;${cursor}">${escapeHtml(String(p.text ?? ''))}</${tag}>`;
    }
    default:
      return `<div id="${compId}">${children}</div>`;
  }
}

function stripTs(tsCode: string): string {
  return tsCode
    .replace(/^\s*import\s+type\s+.*?;\s*$/gm, '')
    .replace(/^\s*interface\s+\w+\s*\{[\s\S]*?\}\s*$/gm, '')
    .replace(/^\s*type\s+\w+\s*=\s*[^;]+;\s*$/gm, '')
    .replace(/\)\s*:\s*Promise<[^>]+>/g, ')')
    .replace(/:\s*(Promise<[^>]+>|Record<[^>]+>|Array<[^>]+>)/g, '')
    .replace(/:\s*(string|number|boolean|void|any|unknown|HTMLElement|HTMLInputElement|MouseEvent|Event)(\[\])?(\s*\|\s*(null|undefined|string|number|boolean))?(?=[\s,)=;\{])/g, '')
    .replace(/\s+as\s+(string|number|boolean|any|unknown|HTMLElement|HTMLInputElement|Record<[^>]+>)/g, '');
}

export const DEFAULT_CODOCK_PREVIEW_CSS = `* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Pretendard','Segoe UI',system-ui,sans-serif; background: #0A0D14; color: #F1F5F9; min-height: 100vh; }
.cd-page { display: flex; flex-direction: column; min-height: 100vh; width: 100%; }
.cd-row { display: flex; flex-direction: row; flex-wrap: wrap; }
.cd-col { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.cd-card { background: #111827; border: 1px solid #1F2937; border-radius: 14px; display: flex; flex-direction: column; gap: 10px; box-shadow: 0 8px 24px rgba(0,0,0,0.25); }
.cd-card-title { font-size: 15.5px; font-weight: 700; color: #22D3EE; }
.cd-divider { border: none; border-top: 1px solid #1F2937; width: 100%; margin: 4px 0; }
.cd-text { line-height: 1.55; }
.cd-btn { padding: 10px 18px; border-radius: 8px; border: none; font-size: 14px; font-weight: 600; cursor: pointer; width: fit-content; transition: transform 0.1s, opacity 0.15s; }
.cd-btn:hover { opacity: 0.92; }
.cd-btn:active { transform: scale(0.98); }
.cd-btn-primary { background: #3B82F6; color: #fff; }
.cd-btn-secondary { background: #1E293B; color: #E2E8F0; border: 1px solid #334155; }
.cd-btn-success { background: #10B981; color: #fff; }
.cd-btn-danger { background: #EF4444; color: #fff; }
.cd-input { background: #0F172A; color: #F8FAFC; border: 1px solid #334155; border-radius: 8px; padding: 10px 12px; font-size: 14px; outline: none; width: 100%; }
.cd-input:focus { border-color: #3B82F6; }
.cd-textarea { resize: vertical; font-family: inherit; }
.cd-switch-row { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; }
.cd-switch-input { width: 17px; height: 17px; accent-color: #3B82F6; cursor: pointer; }
.cd-badge { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; color: #fff; width: fit-content; }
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
.cd-free-board { border: 1px solid #1E293B; }
`;

export function buildLiveHtmlBodyFromUiJson(uiJson: string): string {
  const tree = parseTree(uiJson);
  return renderHtmlNode(tree, 'ROOT');
}

export function buildLivePreviewHtml(projectId: string, projectName: string, uiJson: string, tsCode: string): string {
  const tree = parseTree(uiJson);
  const body = renderHtmlNode(tree, 'ROOT');
  const safeJs = stripTs(tsCode).replace(/<\/script>/gi, '<\\/script>');

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(projectName)}</title>
  <style>
${DEFAULT_CODOCK_PREVIEW_CSS}
    #__codock_toast { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); background: #1E293B; border: 1px solid #22D3EE; color: #fff; padding: 8px 16px; border-radius: 999px; font-size: 13px; font-weight: 600; opacity: 0; transition: opacity 0.2s; pointer-events: none; z-index: 9999; }
    #__codock_toast.show { opacity: 1; }
  </style>
</head>
<body>
${body}
<div id="__codock_toast"></div>
<script>
const codock = (() => {
  const KV_PREFIX = 'codock_preview_${escapeHtml(projectId)}_';
  const STORAGE_PREFIX = 'codock_storage_${escapeHtml(projectId)}_';
  let timer = null;
  function formatYmd(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }
  const getMealImpl = async (options) => {
    const offset = options?.offsetDays ?? 0;
    const ymd = options?.ymd ?? formatYmd(offset);
    return {
      ymd,
      requestedYmd: ymd,
      isExactDate: true,
      dateLabel: ymd.slice(0, 4) + '-' + ymd.slice(4, 6) + '-' + ymd.slice(6, 8),
      offsetDays: offset,
      schoolName: '보독샘플고등학교',
      dishes: ['친환경쌀밥', '미역국', '돈까스', '배추김치'],
      calories: '785.4 Kcal',
      origin: 'mock',
      updatedAt: Date.now(),
    };
  };
  return {
    version: '2.0.0',
    runtime: 'codock-preview',
    toast(msg, level = 'info') {
      const el = document.getElementById('__codock_toast');
      if (el) {
        const colors = { info: '#22D3EE', success: '#10B981', warn: '#F59E0B', error: '#EF4444' };
        el.style.borderColor = colors[level] || '#22D3EE';
        el.textContent = '[' + level.toUpperCase() + '] ' + msg;
        el.classList.add('show');
        clearTimeout(timer);
        timer = setTimeout(() => el.classList.remove('show'), 2600);
      }
      window.parent?.postMessage({ type: 'codock-preview-log', level, msg: String(msg) }, '*');
    },
    alert(msg) { window.alert(String(msg)); },
    delay(ms) { return new Promise((r) => setTimeout(r, Number(ms) || 0)); },
    now(fmt = 'datetime') {
      const d = new Date();
      if (fmt === 'iso') return d.toISOString();
      if (fmt === 'date') return d.toLocaleDateString('ko-KR');
      if (fmt === 'time') return d.toLocaleTimeString('ko-KR');
      return d.toLocaleString('ko-KR');
    },
    kv: {
      async get(k) { return localStorage.getItem(KV_PREFIX + k); },
      async set(k, v) { localStorage.setItem(KV_PREFIX + k, String(v)); },
      async remove(k) { localStorage.removeItem(KV_PREFIX + k); },
    },
    storage: {
      async get(k) {
        const raw = localStorage.getItem(STORAGE_PREFIX + k);
        if (raw === null) return null;
        try { return JSON.parse(raw); } catch { return raw; }
      },
      async set(k, v) { localStorage.setItem(STORAGE_PREFIX + k, JSON.stringify(v)); },
      async remove(k) { localStorage.removeItem(STORAGE_PREFIX + k); },
      async clear() {
        Object.keys(localStorage).filter((k) => k.startsWith(STORAGE_PREFIX)).forEach((k) => localStorage.removeItem(k));
      },
    },
    theme: {
      async get() {
        return { mode: 'dark', accentColor: '#3B82F6', backgroundColor: '#0A0D14', surfaceColor: '#111827', cardColor: '#1E293B', textColor: '#F8FAFC', mutedTextColor: '#94A3B8', borderColor: '#334155' };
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
      setStyle: (id, prop, val) => { const el = document.getElementById(id); if (el) el.style.setProperty(String(prop), String(val)); },
      addClass: (id, cls) => { document.getElementById(id)?.classList.add(String(cls)); },
      removeClass: (id, cls) => { document.getElementById(id)?.classList.remove(String(cls)); },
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
      onChange: (id, fn) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('input', () => fn(el.type === 'checkbox' ? String(el.checked) : el.value));
        el.addEventListener('change', () => fn(el.type === 'checkbox' ? String(el.checked) : el.value));
      },
    },
    os: {
      async clipboardSet(text) { if (navigator.clipboard) await navigator.clipboard.writeText(String(text)); },
      async clipboardGet() { return navigator.clipboard ? await navigator.clipboard.readText() : ''; },
      openUrl(url) { window.open(String(url), '_blank', 'noopener'); },
    },
    net: {
      async fetchText(url, init) { const res = await fetch(String(url), init); return await res.text(); },
      async fetchJson(url, init) { const res = await fetch(String(url), init); return await res.json(); },
      jsonPick(objOrStr, key) {
        try {
          const o = typeof objOrStr === 'string' ? JSON.parse(objOrStr) : objOrStr;
          return o && o[key] !== undefined ? String(o[key]) : '';
        } catch { return ''; }
      },
    },
    node: {
      async readFile() { throw new Error('codock.node.readFile은 Electron 앱에서만 사용할 수 있습니다.'); },
      async writeFile() { throw new Error('codock.node.writeFile은 Electron 앱에서만 사용할 수 있습니다.'); },
      async exec() { throw new Error('codock.node.exec는 Electron 앱에서만 사용할 수 있습니다.'); },
      platform() { return navigator.platform || 'web'; },
    },
    module: {
      open(moduleId) { codock.toast('Bo-dock 모듈 실행: ' + moduleId, 'info'); },
    },
    event: {
      emit(topic, payload) { window.dispatchEvent(new CustomEvent('bodock:' + topic, { detail: payload })); },
      on(topic, fn) { window.addEventListener('bodock:' + topic, (e) => fn(e.detail)); },
    },
    school: {
      async getProfile() {
        return { schoolId: 'mock-school-01', schoolName: '보독샘플고등학교', grade: 2, classNo: 3, mode: 'classroom', role: 'teacher', schoolKind: '고등학교' };
      },
    },
    neis: {
      getMeal: getMealImpl,
      async getTodayMeals() { return ['친환경쌀밥', '미역국', '돈까스', '배추김치']; },
      async getMonthMeals(options) {
        const now = new Date();
        const today = await getMealImpl({ offsetDays: 0 });
        return { year: options?.year ?? now.getFullYear(), month: options?.month ?? now.getMonth() + 1, schoolName: today.schoolName, days: [today], origin: 'mock', updatedAt: Date.now() };
      },
      async getSchedule(options) {
        const now = new Date();
        return {
          year: options?.year ?? now.getFullYear(),
          month: options?.month ?? now.getMonth() + 1,
          schoolName: '보독샘플고등학교',
          events: [
            { ymd: formatYmd(0), title: '학급 자치회 (Mock)', isHoliday: false },
            { ymd: formatYmd(3), title: '수행평가 마감 (Mock)', isHoliday: false },
          ],
          origin: 'mock',
          updatedAt: Date.now(),
        };
      },
    },
    timetable: {
      async getToday(options) {
        return {
          grade: options?.grade ?? 2,
          classNo: options?.classNo ?? 3,
          weekday: options?.weekday ?? Math.min(Math.max(new Date().getDay(), 1), 5),
          isWeekend: false,
          schoolName: '보독샘플고등학교',
          periods: [
            { period: 1, subject: '국어', teacher: '김교사' },
            { period: 2, subject: '수학', teacher: '이교사' },
            { period: 3, subject: '영어', teacher: '박교사' },
            { period: 4, subject: '정보', teacher: '최교사' },
          ],
          origin: 'mock',
          updatedAt: Date.now(),
        };
      },
      async getWeek(options) {
        const today = await this.getToday(options);
        return { ...today, offset: options?.offset ?? 0, days: [today.periods, today.periods, today.periods, today.periods, today.periods] };
      },
    },
    widget: {
      id: 'preview',
      isWidgetMode: false,
      getSize() { return { spanX: 2, spanY: 2, sizeClass: 'medium' }; },
      onResize() { return () => undefined; },
      async openApp(params) { codock.toast('위젯 -> 메인 앱 열기: ' + JSON.stringify(params || {}), 'info'); },
      async requestRefresh() { codock.toast('위젯 새로고침 요청됨', 'info'); },
    },
  };
})();
window.addEventListener('DOMContentLoaded', async () => {
  try {
${safeJs}
  } catch (err) {
    codock.toast('실행 오류: ' + (err?.message || err), 'error');
  }
});
</script>
</body>
</html>`;
}

function hexToDartColor(hex: string, fallback = '0xFF0A0D14'): string {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `0xFF${clean.toUpperCase()}`;
  if (/^[0-9a-fA-F]{8}$/.test(clean)) return `0x${clean.toUpperCase()}`;
  return fallback;
}

function renderDartNode(tree: CraftTree, nodeId: string, indent = 8): string {
  const pad = ' '.repeat(indent);
  const node = tree[nodeId];
  if (!node) return `${pad}const SizedBox.shrink()`;
  const type = getType(node);
  const p = node.props || {};
  const compId = escapeDart(String(p.compId || nodeId));
  const children = (node.nodes || []).map((id) => renderDartNode(tree, id, indent + 4)).join(',\n');

  switch (type) {
    case 'PageContainer':
      return `${pad}Container(\n${pad}  color: const Color(${hexToDartColor(String(p.background || '#0A0D14'))}),\n${pad}  padding: const EdgeInsets.all(${Number(p.padding ?? 20)}.0),\n${pad}  child: SingleChildScrollView(\n${pad}    child: Column(\n${pad}      crossAxisAlignment: CrossAxisAlignment.stretch,\n${pad}      children: [\n${children}\n${pad}      ],\n${pad}    ),\n${pad}  ),\n${pad})`;
    case 'RowBox':
      return `${pad}Wrap(\n${pad}  spacing: ${Number(p.gap ?? 12)}.0,\n${pad}  runSpacing: ${Number(p.gap ?? 12)}.0,\n${pad}  children: [\n${children}\n${pad}  ],\n${pad})`;
    case 'ColumnBox':
      return `${pad}Column(\n${pad}  crossAxisAlignment: CrossAxisAlignment.stretch,\n${pad}  children: [\n${children}\n${pad}  ],\n${pad})`;
    case 'CardBox':
      return `${pad}Card(\n${pad}  color: const Color(${hexToDartColor(String(p.background || '#111827'), '0xFF111827')}),\n${pad}  margin: const EdgeInsets.symmetric(vertical: 6),\n${pad}  child: Padding(\n${pad}    padding: const EdgeInsets.all(${Number(p.padding ?? 18)}.0),\n${pad}    child: Column(\n${pad}      crossAxisAlignment: CrossAxisAlignment.start,\n${pad}      children: [\n${p.title ? `${pad}        const Text('${escapeDart(String(p.title))}', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF22D3EE))),\n${pad}        const SizedBox(height: 8),\n` : ''}${children}\n${pad}      ],\n${pad}    ),\n${pad}  ),\n${pad})`;
    case 'DividerBox':
      return `${pad}const Divider(color: Color(${hexToDartColor(String(p.color || '#1F2937'), '0xFF1F2937')}))`;
    case 'SpacerBox':
      return `${pad}const SizedBox(height: ${Number(p.height ?? 16)}.0)`;
    case 'CodockText':
      return `${pad}Text(_stateText['${compId}'] ?? '${escapeDart(String(p.text ?? '텍스트'))}', style: const TextStyle(fontSize: ${Number(p.fontSize ?? 15)}.0, fontWeight: ${p.bold ? 'FontWeight.bold' : 'FontWeight.normal'}, color: Color(${hexToDartColor(String(p.color || '#F1F5F9'), '0xFFF1F5F9')})))`;
    case 'CodockButton': {
      const bg =
        p.variant === 'danger'
          ? '0xFFEF4444'
          : p.variant === 'success'
            ? '0xFF10B981'
            : p.variant === 'secondary'
              ? '0xFF1E293B'
              : '0xFF3B82F6';
      return `${pad}ElevatedButton(style: ElevatedButton.styleFrom(backgroundColor: const Color(${bg}), foregroundColor: Colors.white), onPressed: () => _handleAction('${compId}'), child: const Text('${escapeDart(String(p.label ?? '버튼'))}'))`;
    }
    case 'CodockInput':
      return `${pad}TextField(style: const TextStyle(color: Colors.white), decoration: const InputDecoration(hintText: '${escapeDart(String(p.placeholder ?? '입력하세요...'))}', filled: true, fillColor: Color(0xFF0F172A), border: OutlineInputBorder()), onChanged: (v) => _inputValues['${compId}'] = v)`;
    case 'CodockTextarea':
      return `${pad}TextField(maxLines: ${Number(p.rows ?? 3)}, style: const TextStyle(color: Colors.white), decoration: const InputDecoration(hintText: '${escapeDart(String(p.placeholder ?? '여러 줄 입력...'))}', filled: true, fillColor: Color(0xFF0F172A), border: OutlineInputBorder()), onChanged: (v) => _inputValues['${compId}'] = v)`;
    case 'CodockSwitch':
      return `${pad}SwitchListTile(title: const Text('${escapeDart(String(p.label ?? '옵션 켜기'))}', style: TextStyle(color: Colors.white)), value: _switchValues['${compId}'] ?? ${Boolean(p.checked)}, onChanged: (v) => setState(() => _switchValues['${compId}'] = v))`;
    case 'CodockSelect': {
      const opts = String(p.options ?? '옵션 1,옵션 2,옵션 3')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const firstOpt = escapeDart(opts[0] || '옵션 1');
      const itemsDart = opts
        .map((o) => `DropdownMenuItem(value: '${escapeDart(o)}', child: Text('${escapeDart(o)}'))`)
        .join(', ');
      return `${pad}DropdownButton<String>(dropdownColor: const Color(0xFF0F172A), style: const TextStyle(color: Colors.white), value: _inputValues['${compId}'] ?? '${firstOpt}', items: const [${itemsDart}], onChanged: (v) { if (v != null) setState(() => _inputValues['${compId}'] = v); })`;
    }
    case 'CodockBadge':
      return `${pad}Chip(backgroundColor: const Color(${hexToDartColor(String(p.color || '#3B82F6'), '0xFF3B82F6')}), label: const Text('${escapeDart(String(p.text ?? 'LIVE'))}', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)))`;
    case 'CodockAlert': {
      const tone = String(p.tone || 'info');
      const bg =
        tone === 'danger'
          ? '0x33EF4444'
          : tone === 'warn'
            ? '0x33F59E0B'
            : tone === 'success'
              ? '0x3310B981'
              : '0x333B82F6';
      const fg =
        tone === 'danger'
          ? '0xFFFCA5A5'
          : tone === 'warn'
            ? '0xFFFCD34D'
            : tone === 'success'
              ? '0xFF6EE7B7'
              : '0xFF93C5FD';
      return `${pad}Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: const Color(${bg}), borderRadius: BorderRadius.circular(10)), child: Text(_stateText['${compId}'] ?? '${escapeDart(String(p.text ?? '안내 메시지입니다.'))}', style: const TextStyle(color: Color(${fg}))))`;
    }
    case 'CodockImage':
      return `${pad}ClipRRect(borderRadius: BorderRadius.circular(${Number(p.radius ?? 10)}.0), child: Image.network('${escapeDart(String(p.src || 'https://placehold.co/600x260/111827/22D3EE?text=Codock+Image'))}', height: ${Number(p.height ?? 180)}.0, width: double.infinity, fit: BoxFit.cover))`;
    case 'CodockStat':
      return `${pad}Card(color: const Color(0xFF0F172A), child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('${escapeDart(String(p.label ?? '오늘의 지표'))}', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 12)), Text(_stateText['${compId}'] ?? '${escapeDart(String(p.value ?? '0'))}', style: const TextStyle(color: Color(${hexToDartColor(String(p.color || '#22D3EE'), '0xFF22D3EE')}), fontSize: 24, fontWeight: FontWeight.bold))])))`;
    case 'CodockProgress': {
      const pct = (Math.max(0, Math.min(100, Number(p.value ?? 60))) / 100).toFixed(2);
      return `${pad}Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('${escapeDart(String(p.label ?? '진행률'))}', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), const SizedBox(height: 6), LinearProgressIndicator(value: ${pct}, color: const Color(${hexToDartColor(String(p.color || '#3B82F6'), '0xFF3B82F6')}), backgroundColor: const Color(0xFF1E293B))])`;
    }
    case 'FreeCanvas':
      return `${pad}SizedBox(\n${pad}  height: ${Number(p.height ?? 360)}.0,\n${pad}  child: Container(\n${pad}    decoration: BoxDecoration(\n${pad}      color: const Color(${hexToDartColor(String(p.background || '#0B1220'), '0xFF0B1220')}),\n${pad}      borderRadius: BorderRadius.circular(${Number(p.radius ?? 14)}.0),\n${pad}    ),\n${pad}    child: Stack(\n${pad}      children: [\n${children}\n${pad}      ],\n${pad}    ),\n${pad}  ),\n${pad})`;
    case 'FreeItem': {
      const x = Number(p.x ?? 0);
      const y = Number(p.y ?? 0);
      const w = Number(p.width ?? 180);
      const h = Number(p.height ?? 56);
      const text = escapeDart(String(p.text ?? ''));
      const fg = hexToDartColor(String(p.color || '#F8FAFC'), '0xFFF8FAFC');
      const bg =
        p.kind === 'button'
          ? '0xFF3B82F6'
          : p.kind === 'text'
            ? '0x00000000'
            : hexToDartColor(String(p.background || '#1E293B'), '0xFF1E293B');
      const inner =
        p.kind === 'button'
          ? `ElevatedButton(style: ElevatedButton.styleFrom(backgroundColor: const Color(${bg}), foregroundColor: const Color(${fg})), onPressed: () => _handleAction('${compId}'), child: const Text('${text}'))`
          : `Container(alignment: ${p.kind === 'text' ? 'Alignment.centerLeft' : 'Alignment.center'}, decoration: BoxDecoration(color: const Color(${bg}), borderRadius: BorderRadius.circular(${Number(p.radius ?? 10)}.0)), child: Text(_stateText['${compId}'] ?? '${text}', style: const TextStyle(color: Color(${fg}), fontSize: ${Number(p.fontSize ?? 14)}.0)))`;
      return `${pad}Positioned(left: ${x}.0, top: ${y}.0, width: ${w}.0, height: ${h}.0, child: ${inner})`;
    }
    default:
      return `${pad}const SizedBox.shrink()`;
  }
}

export function buildLiveFlutterDartPreview(projectName: string, uiJson: string): string {
  const tree = parseTree(uiJson);
  const body = renderDartNode(tree, 'ROOT', 8);
  return `// Auto-generated Flutter dart_eval preview (Bo-dock .flutter.BDM)
import 'package:flutter/material.dart';
import 'package:bodock_root/bridge.dart';

Widget buildRoot() => const _CodockGeneratedApp();
Widget buildWidget(Map<String, dynamic> params) => const _CodockGeneratedApp();

class _CodockGeneratedApp extends StatefulWidget {
  const _CodockGeneratedApp();
  @override
  State<_CodockGeneratedApp> createState() => _CodockGeneratedAppState();
}

class _CodockGeneratedAppState extends State<_CodockGeneratedApp> {
  final Map<String, String> _stateText = {};
  final Map<String, String> _inputValues = {};
  final Map<String, bool> _switchValues = {};

  void _handleAction(String componentId) {
    bodockCallSync('toast.show', {'message': 'Action: ' + componentId, 'level': 'info'});
    setState(() => _stateText[componentId] = 'Triggered: ' + componentId);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF0A0D14),
      appBar: AppBar(title: const Text('${escapeDart(projectName)}')),
      body:
${body},
    );
  }
}
`;
}
