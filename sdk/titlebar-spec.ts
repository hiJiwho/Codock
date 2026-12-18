/**
 * Single-spec custom titlebar specification shared across:
 * - Codock Studio (Electron / React)
 * - Generated Web / .web.BDM / Electron standalone apps
 * - Generated Flutter / .flutter.BDM / Flutter standalone apps
 *
 * Design rules:
 * - Height: 40px
 * - Title: 13px, font-weight 600
 * - Icons: 16px
 * - Controls: Maximize/Restore + Close ONLY (NEVER a Minimize button)
 * - Close hover: #e81123 with white foreground
 * - Tooltips: '최대화' / '복원' / '닫기 (Esc)'
 */

export const TITLEBAR_HEIGHT = 40;
export const TITLEBAR_TITLE_FONT_SIZE = 13;
export const TITLEBAR_TITLE_FONT_WEIGHT = 600;
export const TITLEBAR_ICON_SIZE = 16;
export const TITLEBAR_CLOSE_HOVER_BG = '#e81123';
export const TITLEBAR_CLOSE_HOVER_FG = '#ffffff';

export const TITLEBAR_TOOLTIPS = {
  maximize: '최대화',
  restore: '복원',
  close: '닫기 (Esc)',
} as const;

export type TitlebarControlAction = 'maximize' | 'close';

export const TITLEBAR_CONTROLS: readonly TitlebarControlAction[] = ['maximize', 'close'] as const;
export const TITLEBAR_ALLOW_MINIMIZE = false as const;

export const TITLEBAR_SPEC = {
  height: TITLEBAR_HEIGHT,
  titleFontSize: TITLEBAR_TITLE_FONT_SIZE,
  titleFontWeight: TITLEBAR_TITLE_FONT_WEIGHT,
  iconSize: TITLEBAR_ICON_SIZE,
  closeHoverBg: TITLEBAR_CLOSE_HOVER_BG,
  closeHoverFg: TITLEBAR_CLOSE_HOVER_FG,
  tooltips: TITLEBAR_TOOLTIPS,
  controls: TITLEBAR_CONTROLS,
  allowMinimize: TITLEBAR_ALLOW_MINIMIZE,
} as const;

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildWebTitlebarCss(): string {
  return `
#codock-app-titlebar,
.codock-app-titlebar {
  height: ${TITLEBAR_HEIGHT}px;
  min-height: ${TITLEBAR_HEIGHT}px;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 0 14px;
  background: #111827;
  color: #F8FAFC;
  border-bottom: 1px solid rgba(148, 163, 184, 0.18);
  user-select: none;
  -webkit-user-select: none;
  -webkit-app-region: drag;
  flex-shrink: 0;
  box-sizing: border-box;
  z-index: 9000;
}
.codock-app-titlebar--hidden,
.codock-app-titlebar--desktop-only {
  display: none !important;
}
.codock-app-titlebar-title {
  font-size: ${TITLEBAR_TITLE_FONT_SIZE}px;
  font-weight: ${TITLEBAR_TITLE_FONT_WEIGHT};
  line-height: 1.2;
  color: inherit;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.codock-app-titlebar-controls {
  display: inline-flex;
  align-items: stretch;
  height: 100%;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}
.codock-app-titlebar-btn {
  width: 46px;
  height: ${TITLEBAR_HEIGHT}px;
  border: none;
  background: transparent;
  color: #CBD5E1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: background-color 0.12s ease, color 0.12s ease;
  -webkit-app-region: no-drag;
}
.codock-app-titlebar-btn:hover {
  background: rgba(148, 163, 184, 0.18);
  color: #FFFFFF;
}
.codock-app-titlebar-btn:active {
  background: rgba(148, 163, 184, 0.28);
}
.codock-app-titlebar-btn:focus-visible {
  outline: 2px solid #38BDF8;
  outline-offset: -2px;
}
.codock-app-titlebar-btn--close:hover {
  background: ${TITLEBAR_CLOSE_HOVER_BG};
  color: ${TITLEBAR_CLOSE_HOVER_FG};
}
.codock-app-titlebar-btn--close:active {
  background: #c50f1f;
  color: ${TITLEBAR_CLOSE_HOVER_FG};
}
.codock-app-titlebar-btn--close:focus-visible {
  outline: 2px solid #FCA5A5;
  outline-offset: -2px;
}
.codock-app-titlebar-btn svg {
  width: ${TITLEBAR_ICON_SIZE}px;
  height: ${TITLEBAR_ICON_SIZE}px;
  pointer-events: none;
}
`.trim();
}

const MAXIMIZE_SVG = `<svg width="${TITLEBAR_ICON_SIZE}" height="${TITLEBAR_ICON_SIZE}" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="1.2" stroke="currentColor" stroke-width="1.4"/></svg>`;
const RESTORE_SVG = `<svg width="${TITLEBAR_ICON_SIZE}" height="${TITLEBAR_ICON_SIZE}" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2.5" y="4.5" width="8.5" height="8.5" rx="1" stroke="currentColor" stroke-width="1.35"/><path d="M5.5 4.5V3.5C5.5 2.95 5.95 2.5 6.5 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V9.5C13.5 10.05 13.05 10.5 12.5 10.5H11" stroke="currentColor" stroke-width="1.35"/></svg>`;
const CLOSE_SVG = `<svg width="${TITLEBAR_ICON_SIZE}" height="${TITLEBAR_ICON_SIZE}" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

export function buildWebTitlebarHtml(title: string): string {
  const safeTitle = escapeHtmlText(title || 'Codock App');
  return `<header id="codock-app-titlebar" class="codock-app-titlebar codock-app-titlebar--desktop-only" role="banner" data-titlebar-height="${TITLEBAR_HEIGHT}">
  <span class="codock-app-titlebar-title">${safeTitle}</span>
  <div class="codock-app-titlebar-controls">
    <button type="button" id="codock-tb-max" class="codock-app-titlebar-btn codock-app-titlebar-btn--max" data-action="maximize" title="${TITLEBAR_TOOLTIPS.maximize}" aria-label="${TITLEBAR_TOOLTIPS.maximize}">${MAXIMIZE_SVG}</button>
    <button type="button" id="codock-tb-close" class="codock-app-titlebar-btn codock-app-titlebar-btn--close" data-action="close" title="${TITLEBAR_TOOLTIPS.close}" aria-label="${TITLEBAR_TOOLTIPS.close}">${CLOSE_SVG}</button>
  </div>
</header>`;
}

export function buildWebTitlebarScript(options?: { isPreview?: boolean }): string {
  const isPreview = Boolean(options?.isPreview);
  return `(function () {
  var bar = document.getElementById('codock-app-titlebar');
  if (!bar) return;

  var isWidget = Boolean(window.__BODOCK_WIDGET_MODE__);
  var isPreview = ${JSON.stringify(isPreview)};
  var inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch (_) {
    inIframe = true;
  }
  var hasEmbedParam = false;
  try {
    hasEmbedParam = new URLSearchParams(window.location.search).get('bodock_embed') === '1';
  } catch (_) {
    hasEmbedParam = false;
  }
  var hasBodockHost = Boolean(window.BodockSDK);

  if (isWidget || (!isPreview && (inIframe || hasEmbedParam || hasBodockHost))) {
    bar.classList.add('codock-app-titlebar--hidden');
    return;
  }

  var maxBtn = document.getElementById('codock-tb-max');
  var closeBtn = document.getElementById('codock-tb-close');
  var MAX_SVG = ${JSON.stringify(MAXIMIZE_SVG)};
  var RESTORE_SVG = ${JSON.stringify(RESTORE_SVG)};
  var TIP_MAX = ${JSON.stringify(TITLEBAR_TOOLTIPS.maximize)};
  var TIP_RESTORE = ${JSON.stringify(TITLEBAR_TOOLTIPS.restore)};

  var nativeControls =
    (window.codockElectron && window.codockElectron.windowControls) ||
    (window.codockDesktop && window.codockDesktop.windowControls) ||
    null;

  if (!nativeControls) {
    return;
  }
  bar.classList.remove('codock-app-titlebar--desktop-only');

  function setMaxUi(maximized) {
    if (!maxBtn) return;
    var label = maximized ? TIP_RESTORE : TIP_MAX;
    maxBtn.title = label;
    maxBtn.setAttribute('aria-label', label);
    maxBtn.innerHTML = maximized ? RESTORE_SVG : MAX_SVG;
  }

  if (maxBtn) {
    if (nativeControls && typeof nativeControls.toggleMaximize === 'function') {
      if (typeof nativeControls.isMaximized === 'function') {
        Promise.resolve(nativeControls.isMaximized()).then(function (v) { setMaxUi(Boolean(v)); }).catch(function () {});
      }
      if (typeof nativeControls.onMaximizedChanged === 'function') {
        nativeControls.onMaximizedChanged(function (v) { setMaxUi(Boolean(v)); });
      }
      maxBtn.addEventListener('click', function () {
        Promise.resolve(nativeControls.toggleMaximize()).then(function (v) { setMaxUi(Boolean(v)); }).catch(function () {});
      });
    } else {
      var canFullscreen = Boolean(
        document.fullscreenEnabled ||
        (document.documentElement && typeof document.documentElement.requestFullscreen === 'function')
      );
      if (!canFullscreen) {
        maxBtn.style.display = 'none';
      } else {
        setMaxUi(Boolean(document.fullscreenElement));
        document.addEventListener('fullscreenchange', function () {
          setMaxUi(Boolean(document.fullscreenElement));
        });
        maxBtn.addEventListener('click', function () {
          if (document.fullscreenElement) {
            if (typeof document.exitFullscreen === 'function') {
              Promise.resolve(document.exitFullscreen()).catch(function () {});
            }
          } else if (document.documentElement && typeof document.documentElement.requestFullscreen === 'function') {
            Promise.resolve(document.documentElement.requestFullscreen()).catch(function () {});
          }
        });
      }
    }
  }

  function handleClose() {
    if (nativeControls && typeof nativeControls.close === 'function') {
      nativeControls.close();
      return;
    }
    if (window.BodockSDK && window.BodockSDK.window && typeof window.BodockSDK.window.close === 'function') {
      window.BodockSDK.window.close();
      return;
    }
    if (window.BodockSDK && typeof window.BodockSDK.close === 'function') {
      window.BodockSDK.close();
      return;
    }
    window.close();
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', handleClose);
  }
})();`;
}

export function buildWebTitlebarSnippet(
  title: string,
  options?: { isPreview?: boolean }
): { css: string; html: string; script: string } {
  return {
    css: buildWebTitlebarCss(),
    html: buildWebTitlebarHtml(title),
    script: buildWebTitlebarScript(options),
  };
}

/**
 * Injects the single-spec web titlebar (CSS, HTML header, and behavior script)
 * into an HTML document if not already present.
 */
export function injectWebTitlebar(
  html: string,
  title: string,
  options?: { isPreview?: boolean; includeStyleTag?: boolean }
): string {
  if (/id=["']codock-app-titlebar["']/i.test(html)) {
    return html;
  }

  const { css, html: headerHtml, script } = buildWebTitlebarSnippet(title, options);
  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  const safeScript = script.replace(/<\/script/gi, '<\\/script');
  let out = html;

  if (options?.includeStyleTag !== false) {
    const styleTag = `<style data-codock-titlebar="1">\n${safeCss}\n</style>`;
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, (m) => `${styleTag}\n${m}`);
    } else if (/<head[^>]*>/i.test(out)) {
      out = out.replace(/<head[^>]*>/i, (m) => `${m}\n${styleTag}`);
    } else {
      out = `${styleTag}\n${out}`;
    }
  }

  if (/<body[^>]*>/i.test(out)) {
    out = out.replace(/<body[^>]*>/i, (m) => `${m}\n${headerHtml}`);
  } else {
    out = `${headerHtml}\n${out}`;
  }

  const scriptTag = `<script data-codock-titlebar="1">\n${safeScript}\n</script>`;
  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, (m) => `${scriptTag}\n${m}`);
  } else if (/<\/html>/i.test(out)) {
    out = out.replace(/<\/html>/i, (m) => `${scriptTag}\n${m}`);
  } else {
    out = `${out}\n${scriptTag}`;
  }

  return out;
}

/**
 * Generates the Flutter Dart `_CodockTitleBar` widget class following the exact single spec:
 * - Height: 40.0
 * - Title: 13px / FontWeight.w600
 * - Icons: 16px
 * - Controls: Maximize/Restore + Close ONLY (NO minimize button)
 * - Close hover: #E81123 with white icon
 * - Tooltips: '최대화' / '복원' / '닫기 (Esc)'
 * - Auto-hidden when embedded in `.flutter.BDM` host (`embedded: true`),
 *   visible in standalone Flutter app (`embedded: false`).
 */
export function buildFlutterTitlebarDartSource(): string {
  return `class _CodockTitleBar extends StatefulWidget {
  const _CodockTitleBar({
    required this.title,
    this.embedded = false,
    this.initialMaximized = true,
    this.onToggleMaximize,
    this.onClose,
  });

  final String title;
  final bool embedded;
  final bool initialMaximized;
  final VoidCallback? onToggleMaximize;
  final VoidCallback? onClose;

  @override
  State<_CodockTitleBar> createState() => _CodockTitleBarState();
}

class _CodockTitleBarState extends State<_CodockTitleBar> {
  late bool _isMaximized;
  bool _hoverMax = false;
  bool _hoverClose = false;

  @override
  void initState() {
    super.initState();
    _isMaximized = widget.initialMaximized;
  }

  void _handleToggleMaximize() {
    setState(() => _isMaximized = !_isMaximized);
    widget.onToggleMaximize?.call();
  }

  void _handleClose() {
    if (widget.onClose != null) {
      widget.onClose!();
      return;
    }
    Navigator.of(context).maybePop();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.embedded) {
      return const SizedBox.shrink();
    }
    return Container(
      height: ${TITLEBAR_HEIGHT}.0,
      padding: const EdgeInsets.only(left: 14),
      decoration: const BoxDecoration(
        color: Color(0xFF111827),
        border: Border(bottom: BorderSide(color: Color(0xFF1F2937), width: 1)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              widget.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: ${TITLEBAR_TITLE_FONT_SIZE}.0,
                fontWeight: FontWeight.w${TITLEBAR_TITLE_FONT_WEIGHT},
                color: Colors.white,
              ),
            ),
          ),
          MouseRegion(
            onEnter: (_) => setState(() => _hoverMax = true),
            onExit: (_) => setState(() => _hoverMax = false),
            child: Tooltip(
              message: _isMaximized ? '${TITLEBAR_TOOLTIPS.restore}' : '${TITLEBAR_TOOLTIPS.maximize}',
              child: InkWell(
                onTap: _handleToggleMaximize,
                child: Container(
                  width: 46,
                  height: ${TITLEBAR_HEIGHT}.0,
                  color: _hoverMax ? const Color(0x2E94A3B8) : Colors.transparent,
                  alignment: Alignment.center,
                  child: Icon(
                    _isMaximized ? Icons.filter_none : Icons.crop_square,
                    size: ${TITLEBAR_ICON_SIZE}.0,
                    color: _hoverMax ? Colors.white : const Color(0xFFCBD5E1),
                  ),
                ),
              ),
            ),
          ),
          MouseRegion(
            onEnter: (_) => setState(() => _hoverClose = true),
            onExit: (_) => setState(() => _hoverClose = false),
            child: Tooltip(
              message: '${TITLEBAR_TOOLTIPS.close}',
              child: InkWell(
                onTap: _handleClose,
                child: Container(
                  width: 46,
                  height: ${TITLEBAR_HEIGHT}.0,
                  color: _hoverClose ? const Color(0xFFE81123) : Colors.transparent,
                  alignment: Alignment.center,
                  child: Icon(
                    Icons.close,
                    size: ${TITLEBAR_ICON_SIZE}.0,
                    color: _hoverClose ? Colors.white : const Color(0xFFCBD5E1),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}`;
}
