/**
 * Platform-aware keyboard shortcut formatting & Command Palette matcher.
 * Windows/Linux Chrome intercepts Ctrl+K for the omnibox search bar, so
 * Ctrl+Shift+P is supported and surfaced alongside Ctrl+K on non-macOS platforms.
 */

export interface ShortcutKeyEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export function isMacPlatform(platform?: string, userAgent?: string): boolean {
  const navPlatform =
    platform ??
    (typeof navigator !== 'undefined'
      ? ((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
        navigator.platform ??
        '')
      : '');
  const navUa = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent ?? '' : '');
  return /mac|iphone|ipad|ipod/i.test(navPlatform) || /mac os x|macintosh/i.test(navUa);
}

export function formatModShortcut(key: string, isMac: boolean): string {
  return isMac ? `⌘${key}` : `Ctrl+${key}`;
}

export function getCommandPaletteShortcutLabel(isMac: boolean): string {
  return isMac ? '⌘K' : 'Ctrl+Shift+P';
}

export function getCommandPaletteShortcutTooltip(isMac: boolean): string {
  return isMac ? '⌘K / ⌘⇧P' : 'Ctrl+Shift+P / Ctrl+K';
}

export function isCommandPaletteShortcut(e: ShortcutKeyEventLike): boolean {
  if (!e || typeof e.key !== 'string') return false;
  const mod = Boolean(e.metaKey || e.ctrlKey);
  if (!mod || e.altKey) return false;
  const lower = e.key.toLowerCase();
  if (lower === 'k' && !e.shiftKey) return true;
  if (lower === 'p' && Boolean(e.shiftKey)) return true;
  return false;
}
