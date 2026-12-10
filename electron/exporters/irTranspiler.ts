/**
 * Shared Craft.js JSON IR -> (HTML/CSS/JS) & (Flutter dart_eval Dart) Transpiler.
 * Used by all 3 Codock exporters (.web.BDM, .flutter.BDM, Electron Win/Mac/Linux).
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
    // Fallback to empty root
  }
  return {
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      props: { background: '#0A0D14', padding: 20, gap: 12 },
      nodes: [],
    },
  };
}

/**
 * Extracts all named UI component IDs from the Craft.js tree for Blockly & MCP inspection.
 */
export function extractUiComponents(uiJson: string): Array<{ id: string; type: string; label: string }> {
  const tree = parseCraftTree(uiJson);
  const result: Array<{ id: string; type: string; label: string }> = [];
  for (const [nodeId, node] of Object.entries(tree)) {
    if (nodeId === 'ROOT') continue;
    const props = node.props || {};
    const compId = String(props.compId || nodeId);
    const type = getTypeName(node);
    const label = String(props.text || props.label || props.placeholder || compId);
    result.push({ id: compId, type, label });
  }
  return result;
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
      return `<main id="${compId}" class="cd-page" style="background:${escapeHtml(String(p.background || '#0A0D14'))};padding:${Number(p.padding ?? 20)}px;gap:${Number(p.gap ?? 12)}px;">\n${childrenHtml}\n</main>`;
    case 'RowBox':
      return `<div id="${compId}" class="cd-row" style="gap:${Number(p.gap ?? 12)}px;align-items:${escapeHtml(String(p.align || 'center'))};">\n${childrenHtml}\n</div>`;
    case 'ColumnBox':
      return `<div id="${compId}" class="cd-col" style="gap:${Number(p.gap ?? 12)}px;">\n${childrenHtml}\n</div>`;
    case 'CardBox':
      return `<section id="${compId}" class="cd-card" style="padding:${Number(p.padding ?? 16)}px;">\n${p.title ? `<h3 class="cd-card-title">${escapeHtml(String(p.title))}</h3>` : ''}\n${childrenHtml}\n</section>`;
    case 'CodockText': {
      const size = Number(p.fontSize ?? 16);
      const weight = p.bold ? 700 : 400;
      const color = escapeHtml(String(p.color || '#F1F5F9'));
      return `<p id="${compId}" class="cd-text" style="font-size:${size}px;font-weight:${weight};color:${color};">${escapeHtml(String(p.text ?? '텍스트'))}</p>`;
    }
    case 'CodockButton': {
      const variant = String(p.variant || 'primary');
      return `<button id="${compId}" class="cd-btn cd-btn-${escapeHtml(variant)}">${escapeHtml(String(p.label ?? '버튼'))}</button>`;
    }
    case 'CodockInput':
      return `<input id="${compId}" class="cd-input" type="${escapeHtml(String(p.inputType || 'text'))}" placeholder="${escapeHtml(String(p.placeholder ?? '입력하세요...'))}" value="${escapeHtml(String(p.defaultValue ?? ''))}" />`;
    case 'CodockBadge':
      return `<span id="${compId}" class="cd-badge" style="background:${escapeHtml(String(p.color || '#3B82F6'))};">${escapeHtml(String(p.text ?? 'LIVE'))}</span>`;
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
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.cd-card-title { font-size: 16px; font-weight: 600; color: #22D3EE; }
.cd-text { line-height: 1.5; }
.cd-btn {
  padding: 10px 18px;
  border-radius: 8px;
  border: none;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.1s, opacity 0.15s;
}
.cd-btn:active { transform: scale(0.98); }
.cd-btn-primary { background: #3B82F6; color: #FFFFFF; }
.cd-btn-secondary { background: #1E293B; color: #E2E8F0; border: 1px solid #334155; }
.cd-btn-danger { background: #EF4444; color: #FFFFFF; }
.cd-input {
  background: #0F172A;
  color: #F8FAFC;
  border: 1px solid #334155;
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 14px;
  outline: none;
}
.cd-input:focus { border-color: #3B82F6; }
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
`;

export function stripSimpleTypeScript(tsCode: string): string {
  // Lightweight TS-to-JS strip for Codock TS subset (interfaces, type annotations, as casts)
  return tsCode
    .replace(/^\s*import\s+type\s+.*?;\s*$/gm, '')
    .replace(/^\s*interface\s+\w+\s*\{[\s\S]*?\}\s*$/gm, '')
    .replace(/:\s*(string|number|boolean|void|any|unknown|Promise<[^>]+>|string\[\]|number\[\])\b/g, '')
    .replace(/\s+as\s+(string|number|boolean|any|unknown|HTMLElement|HTMLInputElement)\b/g, '');
}

export function buildWebBundleFiles(input: TranspileInput): {
  html: string;
  css: string;
  js: string;
} {
  const tree = parseCraftTree(input.uiJson);
  const bodyHtml = renderNodeToHtml(tree, 'ROOT');
  const runnableJs = stripSimpleTypeScript(input.tsCode || '');

  const runtimeShim = `
// Codock Runtime Shim (Bo-dock WebView / Electron / Browser Mock)
const codock = (() => {
  const hasBodock = typeof window !== 'undefined' && !!window.BodockSDK;
  const hasDesktop = typeof window !== 'undefined' && !!window.codockDesktop;
  const KV_PREFIX = 'codock_kv_${input.id}_';
  return {
    runtime: hasBodock ? 'bodock-web' : (hasDesktop ? 'electron' : 'browser-mock'),
    toast(msg, level = 'info') {
      if (hasBodock && window.BodockSDK.toast) return window.BodockSDK.toast(msg, level);
      if (hasDesktop && window.codockDesktop.toast) window.codockDesktop.toast(msg, level);
      let el = document.getElementById('__codock_toast');
      if (!el) {
        el = document.createElement('div');
        el.id = '__codock_toast';
        el.style.cssText = 'position:fixed;bottom:16px;left:50%;transform:translateX(-50%);background:#1E293B;border:1px solid #22D3EE;color:#fff;padding:8px 16px;border-radius:999px;font-size:13px;font-weight:600;z-index:9999;box-shadow:0 8px 24px rgba(0,0,0,0.45);';
        document.body.appendChild(el);
      }
      el.textContent = '[' + String(level).toUpperCase() + '] ' + String(msg);
      el.style.opacity = '1';
      clearTimeout(window.__codockToastTimer);
      window.__codockToastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2800);
    },
    delay(ms) { return new Promise((r) => setTimeout(r, Number(ms) || 0)); },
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
      setText: (id, t) => { const el = document.getElementById(id); if (el) el.textContent = String(t); },
      getValue: (id) => document.getElementById(id)?.value ?? '',
      setValue: (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); },
      setVisible: (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v ? '' : 'none'; },
      onClick: (id, fn) => { document.getElementById(id)?.addEventListener('click', () => fn()); },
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
    module: {
      open(moduleId) {
        if (hasBodock && window.BodockSDK.openModuleApp) return window.BodockSDK.openModuleApp(String(moduleId));
        codock.toast('Bo-dock 모듈 실행 요청: ' + moduleId, 'info');
      },
    },
    event: {
      emit(topic, payload) {
        if (hasBodock && window.BodockSDK.emitEvent) return window.BodockSDK.emitEvent(String(topic), String(payload));
        window.dispatchEvent(new CustomEvent('bodock:' + topic, { detail: payload }));
      },
    },
    net: {
      async fetchText(url) {
        const res = await fetch(String(url));
        return await res.text();
      },
    },
    neis: {
      async getTodayMeals() {
        if (hasBodock && window.BodockSDK.neis?.getTodayMeals) return window.BodockSDK.neis.getTodayMeals();
        return ['친환경쌀밥', '미역국', '돈까스', '배추김치'];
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
      return `${pad}Container(\n${pad}  color: const Color(${hexToDartColor(String(p.background || '#0A0D14'))}),\n${pad}  padding: const EdgeInsets.all(${Number(p.padding ?? 20)}.0),\n${pad}  child: SingleChildScrollView(\n${pad}    child: Column(\n${pad}      crossAxisAlignment: CrossAxisAlignment.stretch,\n${pad}      children: [\n${childrenDart}\n${pad}      ],\n${pad}    ),\n${pad}  ),\n${pad})`;
    case 'RowBox':
      return `${pad}Wrap(\n${pad}  spacing: ${Number(p.gap ?? 12)}.0,\n${pad}  runSpacing: ${Number(p.gap ?? 12)}.0,\n${pad}  children: [\n${childrenDart}\n${pad}  ],\n${pad})`;
    case 'ColumnBox':
      return `${pad}Column(\n${pad}  crossAxisAlignment: CrossAxisAlignment.stretch,\n${pad}  children: [\n${childrenDart}\n${pad}  ],\n${pad})`;
    case 'CardBox':
      return `${pad}Card(\n${pad}  color: const Color(0xFF111827),\n${pad}  margin: const EdgeInsets.symmetric(vertical: 6),\n${pad}  child: Padding(\n${pad}    padding: const EdgeInsets.all(${Number(p.padding ?? 16)}.0),\n${pad}    child: Column(\n${pad}      crossAxisAlignment: CrossAxisAlignment.start,\n${pad}      children: [\n${p.title ? `${pad}        const Text('${escapeDart(String(p.title))}', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Color(0xFF22D3EE))),\n${pad}        const SizedBox(height: 8),\n` : ''}${childrenDart}\n${pad}      ],\n${pad}    ),\n${pad}  ),\n${pad})`;
    case 'CodockText':
      return `${pad}Padding(\n${pad}  padding: const EdgeInsets.symmetric(vertical: 4),\n${pad}  child: Text(\n${pad}    _stateText['${compId}'] ?? '${escapeDart(String(p.text ?? '텍스트'))}',\n${pad}    style: const TextStyle(fontSize: ${Number(p.fontSize ?? 16)}.0, fontWeight: ${p.bold ? 'FontWeight.bold' : 'FontWeight.normal'}, color: Color(${hexToDartColor(String(p.color || '#F1F5F9'), '0xFFF1F5F9')})),\n${pad}  ),\n${pad})`;
    case 'CodockButton': {
      const variant = String(p.variant || 'primary');
      const bg =
        variant === 'danger'
          ? '0xFFEF4444'
          : variant === 'secondary'
            ? '0xFF1E293B'
            : '0xFF3B82F6';
      return `${pad}Padding(\n${pad}  padding: const EdgeInsets.symmetric(vertical: 4),\n${pad}  child: ElevatedButton(\n${pad}    style: ElevatedButton.styleFrom(backgroundColor: const Color(${bg}), foregroundColor: Colors.white),\n${pad}    onPressed: () => _handleAction('${compId}'),\n${pad}    child: const Text('${escapeDart(String(p.label ?? '버튼'))}'),\n${pad}  ),\n${pad})`;
    }
    case 'CodockInput':
      return `${pad}Padding(\n${pad}  padding: const EdgeInsets.symmetric(vertical: 4),\n${pad}  child: TextField(\n${pad}    style: const TextStyle(color: Colors.white),\n${pad}    decoration: const InputDecoration(\n${pad}      hintText: '${escapeDart(String(p.placeholder ?? '입력하세요...'))}',\n${pad}      hintStyle: TextStyle(color: Color(0xFF94A3B8)),\n${pad}      filled: true,\n${pad}      fillColor: Color(0xFF0F172A),\n${pad}      border: OutlineInputBorder(),\n${pad}    ),\n${pad}    onChanged: (v) => _inputValues['${compId}'] = v,\n${pad}  ),\n${pad})`;
    case 'CodockBadge':
      return `${pad}Chip(\n${pad}  backgroundColor: const Color(${hexToDartColor(String(p.color || '#3B82F6'), '0xFF3B82F6')}),\n${pad}  label: const Text('${escapeDart(String(p.text ?? 'LIVE'))}', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),\n${pad})`;
    default:
      return `${pad}const SizedBox.shrink()`;
  }
}

/**
 * Transpiles Craft.js JSON + Codock TS into a Bo-dock `dart_eval` (.flutter.BDM) Dart entry file.
 */
export function buildFlutterDartSource(input: TranspileInput): string {
  if (input.dartCodeOverride && input.dartCodeOverride.trim().length > 0) {
    return input.dartCodeOverride;
  }
  const tree = parseCraftTree(input.uiJson);
  const bodyWidget = renderNodeToDart(tree, 'ROOT', 8);

  return `// Auto-generated by Codock Studio for Bo-dock dart_eval (.flutter.BDM)
import 'package:flutter/material.dart';
import 'package:bodock_root/bridge.dart';

Widget buildModuleApp(Map<String, dynamic> params) {
  return const _CodockGeneratedApp();
}

Widget buildWidget(Map<String, dynamic> params) {
  return const _CodockGeneratedApp();
}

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
    setState(() {
      _stateText[componentId] = 'Clicked: ' + componentId;
    });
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
