/**
 * Isolated web popup preview renderer (CDK-R3-01).
 *
 * Never writes untrusted/user-generated HTML directly into a same-origin
 * `about:blank` popup document (which would expose `localStorage`,
 * `codock_google_access_token`, and `window.opener`). Instead, writes a
 * fixed, script-free wrapper document containing a sandboxed `<iframe srcdoc>`
 * WITHOUT `allow-same-origin` so user code executes in an opaque origin.
 */
export const POPUP_PREVIEW_SANDBOX_FLAGS =
  'allow-scripts allow-forms allow-modals allow-popups allow-downloads';

// CDK-R66-01 / CDK-R67-06: CSP3 requires srcdoc iframes to inherit parent CSP; permit inline preview runtime/data/blob while locking down connect-src, base-uri, and form-action
export const POPUP_PREVIEW_WRAPPER_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none';";

export function escapePopupHtmlText(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildSandboxedPopupWrapperHtml(title: string): string {
  const safeTitle = escapePopupHtmlText(title || 'Codock 미리보기');
  return [
    '<!DOCTYPE html>',
    '<html lang="ko">',
    '<head>',
    '<meta charset="UTF-8" />',
    `<meta http-equiv="Content-Security-Policy" content="${POPUP_PREVIEW_WRAPPER_CSP}" />`,
    '<meta name="viewport" content="width=device-width,initial-scale=1" />',
    `<title>${safeTitle}</title>`,
    '<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0A0D14;}iframe{display:block;width:100%;height:100%;border:0;background:#FFFFFF;}</style>',
    '</head>',
    '<body>',
    `<iframe id="codock-preview-frame" title="${safeTitle}" sandbox="${POPUP_PREVIEW_SANDBOX_FLAGS}" referrerpolicy="no-referrer"></iframe>`,
    '</body>',
    '</html>',
  ].join('');
}

export function renderSandboxedPopupPreview(
  popup: Window | null | undefined,
  title: string,
  previewHtml: string
): boolean {
  if (!popup || typeof previewHtml !== 'string') return false;
  try {
    if (popup.closed) return false;
    const wrapperHtml = buildSandboxedPopupWrapperHtml(title);
    popup.document.open();
    popup.document.write(wrapperHtml);
    popup.document.close();

    const iframe = popup.document.getElementById('codock-preview-frame') as HTMLIFrameElement | null;
    if (!iframe) return false;
    // Always enforce sandbox attribute without allow-same-origin before assigning srcdoc
    iframe.setAttribute('sandbox', POPUP_PREVIEW_SANDBOX_FLAGS);
    iframe.srcdoc = previewHtml;
    popup.focus();
    return true;
  } catch {
    return false;
  }
}
