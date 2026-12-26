/**
 * Container-scoped scroll tracking for Command Palette listbox.
 * Keeps the active option visible inside `#ide-palette-listbox` on keyboard
 * navigation (ArrowDown, ArrowUp, Home, End) without scrolling outer ancestors.
 */

export interface PaletteScrollGeometry {
  listTop: number;
  listBottom: number;
  listScrollTop: number;
  listScrollHeight: number;
  listClientHeight: number;
  itemTop: number;
  itemBottom: number;
  padding?: number;
}

export function computePaletteScrollTop(geo: PaletteScrollGeometry): number {
  const pad =
    typeof geo.padding === 'number' && Number.isFinite(geo.padding)
      ? Math.max(0, geo.padding)
      : 6;
  const maxScroll = Math.max(0, geo.listScrollHeight - geo.listClientHeight);
  let next = geo.listScrollTop;

  if (geo.itemTop < geo.listTop + pad) {
    next = geo.listScrollTop - (geo.listTop + pad - geo.itemTop);
  } else if (geo.itemBottom > geo.listBottom - pad) {
    next = geo.listScrollTop + (geo.itemBottom - (geo.listBottom - pad));
  }

  if (!Number.isFinite(maxScroll) || !Number.isFinite(next)) return 0;
  return Math.min(maxScroll, Math.max(0, Math.round(next)));
}

export interface PaletteListElementLike {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  getBoundingClientRect: () => { top: number; bottom: number };
  querySelector?: (selector: string) => PaletteOptionElementLike | null;
}

export interface PaletteOptionElementLike {
  getBoundingClientRect: () => { top: number; bottom: number };
}

export function syncPaletteScrollToActiveOption(
  listEl: PaletteListElementLike | null | undefined,
  activeOptionEl: PaletteOptionElementLike | null | undefined,
  padding = 6
): number | null {
  if (!listEl || !activeOptionEl) return null;
  const listRect = listEl.getBoundingClientRect();
  const itemRect = activeOptionEl.getBoundingClientRect();
  const nextScrollTop = computePaletteScrollTop({
    listTop: listRect.top,
    listBottom: listRect.bottom,
    listScrollTop: listEl.scrollTop,
    listScrollHeight: listEl.scrollHeight,
    listClientHeight: listEl.clientHeight,
    itemTop: itemRect.top,
    itemBottom: itemRect.bottom,
    padding,
  });
  if (listEl.scrollTop !== nextScrollTop) {
    listEl.scrollTop = nextScrollTop;
  }
  return nextScrollTop;
}
