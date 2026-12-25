import React, { createContext, useContext } from 'react';
import { useNode } from '@craftjs/core';
import { FreeCanvas, FreeItem } from './FreeCanvas';
import { resolveAssetSrc, makeAssetRef, isSafeAssetDataUri, type CodockAsset } from '../../../sdk/asset-utils';

export { FreeCanvas, FreeItem };

export const CodockAssetsContext = createContext<CodockAsset[]>([]);

const ASSET_DRAG_MIME = 'application/x-codock-asset';

function readDroppedAssetRef(e: React.DragEvent): { ref: string; kind: string } | null {
  try {
    const raw = e.dataTransfer.getData(ASSET_DRAG_MIME);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: unknown; kind?: unknown };
    if (typeof parsed?.id !== 'string' || !parsed.id.trim()) return null;
    const kind = typeof parsed.kind === 'string' && parsed.kind.trim() ? parsed.kind.trim() : 'image';
    return { ref: makeAssetRef(parsed.id.trim()), kind };
  } catch {
    return null;
  }
}

function useResolvedAssetUrl(raw?: string): string {
  const assets = useContext(CodockAssetsContext);
  return raw ? resolveAssetSrc(raw, assets) : '';
}

export function toSafeCssBgUrl(url?: string): string | undefined {
  if (typeof url !== 'string') return undefined;
  const trimmed = url.trim().replace(/[\r\n]/g, '');
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return undefined;
  if (/^(?:javascript|vbscript|file|asset|blob|ftp|chrome|filesystem|electron):/i.test(trimmed)) return undefined;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^(?:https?|data):/i.test(trimmed)) return undefined;
  if (/^data:/i.test(trimmed)) {
    if (/^data:image\/svg\+xml/i.test(trimmed)) {
      if (typeof isSafeAssetDataUri !== 'function' || !isSafeAssetDataUri(trimmed)) {
        return undefined;
      }
    } else if (
      !/^data:image\/(?:png|jpe?g|webp|gif|bmp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
    ) {
      return undefined;
    }
  }
  const escaped = trimmed
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
  return escaped ? `url("${escaped}")` : undefined;
}

export function parseSelectOptionItems(options: unknown): string[] {
  return String(options ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function toSafeImgSrc(url?: string): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return '';
  if (/^(?:javascript|vbscript|file|asset|blob|ftp|chrome|filesystem|electron):/i.test(trimmed)) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^(?:https?|data):/i.test(trimmed)) return '';
  if (/^data:/i.test(trimmed)) {
    if (/^data:image\/svg\+xml/i.test(trimmed)) {
      if (typeof isSafeAssetDataUri === 'function') {
        return isSafeAssetDataUri(trimmed) ? trimmed : '';
      }
      const ci = trimmed.indexOf(',');
      const hdr = ci >= 0 ? trimmed.slice(0, ci).toLowerCase() : '';
      if (!/^data:image\/svg\+xml(?:;charset=utf-8)?(?:;base64)?$/i.test(hdr)) return '';
      const rawPayload = trimmed.slice(ci + 1);
      let decoded = '';
      try {
        decoded = hdr.endsWith(';base64')
          ? typeof Buffer !== 'undefined'
            ? Buffer.from(rawPayload.replace(/\s+/g, ''), 'base64').toString('utf8')
            : atob(rawPayload.replace(/\s+/g, ''))
          : decodeURIComponent(rawPayload);
      } catch {
        return '';
      }
      if (/<\s*(?:[a-z0-9_.-]+:)?(?:script|foreignobject|iframe|object|embed|meta|link|base|animate|animatetransform|animatemotion|set|use|feimage|handler|listener)\b|<!\[cdata\[|\bon[a-z]+\s*=|\b(?:javascript|vbscript)\s*:|\bdata\s*:(?!image\/(?:png|jpe?g|webp|gif)\b)|@import\b|url\s*\(\s*(?!['"]?#[^)'"]+['"]?\s*\))/i.test(decoded.replace(/\u0000+/g, ''))) {
        return '';
      }
      return trimmed;
    }
    if (!/^data:image\/(?:png|jpe?g|webp|gif|bmp|x-icon|vnd\.microsoft\.icon)(?:;[a-z0-9._-]+=[a-z0-9._-]+)*(?:;base64)?,/i.test(trimmed)) {
      return '';
    }
  }
  return trimmed;
}

export function clampProgressPercent(value: unknown): number {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return 0;
  return Math.max(0, Math.min(100, numericValue));
}

function useCraftNode() {
  return useNode((node) => ({
    selected: node.events.selected,
    hovered: node.events.hovered,
  }));
}

function nodeClass(selected: boolean, hovered: boolean): string {
  return selected ? 'fb-node-selected' : hovered ? 'fb-node-hover' : '';
}

/* 1. PageContainer */
export const PageContainer: React.FC<{
  background?: string;
  backgroundImage?: string;
  padding?: number;
  gap?: number;
  children?: React.ReactNode;
}> & { craft?: unknown } = ({
  background = '#0A0D14',
  backgroundImage = '',
  padding = 24,
  gap = 14,
  children,
}) => {
  const {
    connectors: { connect, drag },
    actions: { setProp },
    selected,
  } = useNode((node) => ({
    selected: node.events.selected,
    hovered: node.events.hovered,
  }));
  const resolvedBgImage = useResolvedAssetUrl(backgroundImage);

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={selected ? 'fb-node-selected' : ''}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(ASSET_DRAG_MIME)) e.preventDefault();
      }}
      onDrop={(e) => {
        const dropped = readDroppedAssetRef(e);
        if (dropped && (dropped.kind === 'background' || dropped.kind === 'image')) {
          e.preventDefault();
          e.stopPropagation();
          setProp((p: Record<string, unknown>) => {
            p.backgroundImage = dropped.ref;
          });
        }
      }}
      style={{
        background,
        backgroundImage: toSafeCssBgUrl(resolvedBgImage),
        backgroundSize: resolvedBgImage ? 'cover' : undefined,
        backgroundPosition: resolvedBgImage ? 'center' : undefined,
        padding: `${padding}px`,
        display: 'flex',
        flexDirection: 'column',
        gap: `${gap}px`,
        minHeight: '580px',
        width: '100%',
      }}
    >
      {children}
    </div>
  );
};
PageContainer.craft = {
  displayName: '페이지 (Root)',
  props: { background: '#0A0D14', backgroundImage: '', padding: 24, gap: 14 },
  rules: { canDrag: () => false },
};

/* 2. CardBox */
export const CardBox: React.FC<{
  compId?: string;
  title?: string;
  padding?: number;
  margin?: number;
  gap?: number;
  background?: string;
  backgroundImage?: string;
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  children?: React.ReactNode;
}> & { craft?: unknown } = ({
  title = '카드 제목',
  padding = 18,
  margin = 0,
  gap = 10,
  background = '#111827',
  backgroundImage = '',
  radius = 14,
  borderWidth = 1,
  borderColor = '#1F2937',
  children,
}) => {
  const {
    connectors: { connect, drag },
    actions: { setProp },
    selected,
    hovered,
  } = useNode((node) => ({
    selected: node.events.selected,
    hovered: node.events.hovered,
  }));
  const resolvedBgImage = useResolvedAssetUrl(backgroundImage);

  return (
    <section
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(ASSET_DRAG_MIME)) e.preventDefault();
      }}
      onDrop={(e) => {
        const dropped = readDroppedAssetRef(e);
        if (dropped && (dropped.kind === 'background' || dropped.kind === 'image')) {
          e.preventDefault();
          e.stopPropagation();
          setProp((p: Record<string, unknown>) => {
            p.backgroundImage = dropped.ref;
          });
        }
      }}
      style={{
        background,
        backgroundImage: toSafeCssBgUrl(resolvedBgImage),
        backgroundSize: resolvedBgImage ? 'cover' : undefined,
        backgroundPosition: resolvedBgImage ? 'center' : undefined,
        border: `${borderWidth}px solid ${borderColor}`,
        borderRadius: `${radius}px`,
        padding: `${padding}px`,
        margin: margin ? `${margin}px 0` : undefined,
        display: 'flex',
        flexDirection: 'column',
        gap: `${gap}px`,
        minHeight: '72px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
      }}
    >
      {title && <h3 style={{ fontSize: '15.5px', fontWeight: 700, color: '#22D3EE' }}>{title}</h3>}
      {children}
    </section>
  );
};
CardBox.craft = {
  displayName: '카드',
  props: { compId: 'card_1', title: '카드 제목', padding: 18, background: '#111827', radius: 14 },
};

/* 3. RowBox */
export const RowBox: React.FC<{
  compId?: string;
  gap?: number;
  padding?: number;
  margin?: number;
  align?: string;
  justify?: string;
  background?: string;
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  children?: React.ReactNode;
}> & { craft?: unknown } = ({
  gap = 12,
  padding = 4,
  margin = 0,
  align = 'center',
  justify = 'flex-start',
  background,
  radius = 8,
  borderWidth = 0,
  borderColor = 'transparent',
  children,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{
        display: 'flex',
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: `${gap}px`,
        alignItems: align,
        justifyContent: justify,
        minHeight: '40px',
        padding: `${padding}px`,
        margin: margin ? `${margin}px 0` : undefined,
        background: background || undefined,
        borderRadius: `${radius}px`,
        border: borderWidth ? `${borderWidth}px solid ${borderColor}` : undefined,
      }}
    >
      {children}
    </div>
  );
};
RowBox.craft = {
  displayName: '가로 행',
  props: { compId: 'row_1', gap: 12, align: 'center', justify: 'flex-start' },
};

/* 4. ColumnBox */
export const ColumnBox: React.FC<{
  compId?: string;
  gap?: number;
  padding?: number;
  margin?: number;
  background?: string;
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  children?: React.ReactNode;
}> & { craft?: unknown } = ({
  gap = 10,
  padding = 4,
  margin = 0,
  background,
  radius = 8,
  borderWidth = 0,
  borderColor = 'transparent',
  children,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minWidth: '140px',
        gap: `${gap}px`,
        minHeight: '52px',
        padding: `${padding}px`,
        margin: margin ? `${margin}px 0` : undefined,
        background: background || undefined,
        borderRadius: `${radius}px`,
        border: borderWidth ? `${borderWidth}px solid ${borderColor}` : undefined,
      }}
    >
      {children}
    </div>
  );
};
ColumnBox.craft = {
  displayName: '세로 열',
  props: { compId: 'col_1', gap: 10 },
};

/* 5. DividerBox */
export const DividerBox: React.FC<{
  compId?: string;
  color?: string;
  margin?: number;
}> & { craft?: unknown } = ({ color = '#1F2937', margin = 0 }) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{ padding: '6px 0', margin: margin ? `${margin}px 0` : undefined, width: '100%' }}
    >
      <hr style={{ border: 'none', borderTop: `1px solid ${color}` }} />
    </div>
  );
};
DividerBox.craft = {
  displayName: '구분선',
  props: { compId: 'divider_1', color: '#1F2937' },
};

/* 6. SpacerBox */
export const SpacerBox: React.FC<{ compId?: string; height?: number }> & { craft?: unknown } = ({
  height = 16,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{
        height: `${height}px`,
        width: '100%',
        background: selected || hovered ? 'rgba(13, 153, 255, 0.1)' : 'transparent',
        borderRadius: '4px',
      }}
    />
  );
};
SpacerBox.craft = {
  displayName: '여백',
  props: { compId: 'spacer_1', height: 16 },
};

/* 7. CodockText */
export const CodockText: React.FC<{
  compId?: string;
  text?: string;
  fontSize?: number;
  bold?: boolean;
  fontWeight?: number;
  color?: string;
  align?: string;
  margin?: number;
}> & { craft?: unknown } = ({
  text = '텍스트를 입력하세요',
  fontSize = 15,
  bold = false,
  fontWeight,
  color = '#F1F5F9',
  align = 'left',
  margin = 0,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  const resolvedWeight = fontWeight ?? (bold ? 700 : 400);

  return (
    <p
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{
        fontSize: `${fontSize}px`,
        fontWeight: resolvedWeight,
        color,
        textAlign: align as 'left' | 'center' | 'right',
        lineHeight: 1.55,
        whiteSpace: 'pre-line',
        margin: margin ? `${margin}px 0` : undefined,
      }}
    >
      {text}
    </p>
  );
};
CodockText.craft = {
  displayName: '텍스트',
  props: { compId: 'txt_1', text: '텍스트를 입력하세요', fontSize: 15, bold: false, color: '#F1F5F9', align: 'left' },
};

/* 8. CodockButton */
export const CodockButton: React.FC<{
  compId?: string;
  label?: string;
  variant?: 'primary' | 'secondary' | 'success' | 'danger';
  fullWidth?: boolean;
  backgroundImage?: string;
  radius?: number;
  fontSize?: number;
  margin?: number;
  borderWidth?: number;
  borderColor?: string;
}> & { craft?: unknown } = ({
  label = '실행 버튼',
  variant = 'primary',
  fullWidth = false,
  backgroundImage = '',
  radius = 8,
  fontSize = 13,
  margin = 0,
  borderWidth,
  borderColor,
}) => {
  const {
    connectors: { connect, drag },
    actions: { setProp },
    selected,
    hovered,
  } = useNode((node) => ({
    selected: node.events.selected,
    hovered: node.events.hovered,
  }));
  const resolvedBgImage = useResolvedAssetUrl(backgroundImage);

  const bg =
    variant === 'danger'
      ? '#EF4444'
      : variant === 'success'
        ? '#10B981'
        : variant === 'secondary'
          ? '#1E293B'
          : '#3B82F6';

  const resolvedBorder =
    borderWidth !== undefined && borderWidth > 0
      ? `${borderWidth}px solid ${borderColor || '#334155'}`
      : variant === 'secondary'
        ? '1px solid #334155'
        : 'none';

  return (
    <button
      type="button"
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(ASSET_DRAG_MIME)) e.preventDefault();
      }}
      onDrop={(e) => {
        const dropped = readDroppedAssetRef(e);
        if (dropped && (dropped.kind === 'image' || dropped.kind === 'background')) {
          e.preventDefault();
          e.stopPropagation();
          setProp((p: Record<string, unknown>) => {
            p.backgroundImage = dropped.ref;
          });
        }
      }}
      style={{
        padding: '10px 18px',
        minHeight: '44px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '6px',
        margin: margin ? `${margin}px 0` : undefined,
        borderRadius: `${radius}px`,
        background: bg,
        backgroundImage: toSafeCssBgUrl(resolvedBgImage),
        backgroundSize: resolvedBgImage ? 'cover' : undefined,
        backgroundPosition: resolvedBgImage ? 'center' : undefined,
        border: resolvedBorder,
        color: '#FFFFFF',
        fontSize: `${fontSize}px`,
        fontWeight: 600,
        cursor: 'pointer',
        width: fullWidth ? '100%' : 'fit-content',
      }}
    >
      {label}
    </button>
  );
};
CodockButton.craft = {
  displayName: '버튼',
  props: { compId: 'btn_1', label: '실행 버튼', variant: 'primary', fullWidth: false },
};

/* 9. CodockBadge */
export const CodockBadge: React.FC<{
  compId?: string;
  text?: string;
  color?: string;
  radius?: number;
  fontSize?: number;
}> & { craft?: unknown } = ({ text = 'CODOCK', color = '#3B82F6', radius = 999, fontSize = 12 }) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  return (
    <span
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '3px 10px',
        borderRadius: `${radius}px`,
        fontSize: `${fontSize}px`,
        fontWeight: 700,
        background: color,
        color: '#FFFFFF',
        width: 'fit-content',
      }}
    >
      {text}
    </span>
  );
};
CodockBadge.craft = {
  displayName: '배지',
  props: { compId: 'badge_1', text: 'CODOCK', color: '#3B82F6' },
};

/* 10. CodockAlert */
export const CodockAlert: React.FC<{
  compId?: string;
  text?: string;
  tone?: 'info' | 'success' | 'warn' | 'danger';
  radius?: number;
  margin?: number;
}> & { craft?: unknown } = ({ text = '중요 안내 메시지입니다.', tone = 'info', radius = 10, margin = 0 }) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  const styles: Record<string, { bg: string; border: string; color: string }> = {
    info: { bg: 'rgba(59,130,246,0.12)', border: 'rgba(59,130,246,0.4)', color: '#93C5FD' },
    success: { bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.4)', color: '#6EE7B7' },
    warn: { bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.4)', color: '#FCD34D' },
    danger: { bg: 'rgba(239,68,68,0.12)', border: 'rgba(239,68,68,0.4)', color: '#FCA5A5' },
  };
  const st = styles[tone] || styles.info;

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{
        padding: '12px 14px',
        margin: margin ? `${margin}px 0` : undefined,
        borderRadius: `${radius}px`,
        background: st.bg,
        border: `1px solid ${st.border}`,
        color: st.color,
        fontSize: '13.5px',
        fontWeight: 500,
      }}
    >
      {text}
    </div>
  );
};
CodockAlert.craft = {
  displayName: '알림 배너',
  props: { compId: 'alert_1', text: '중요 안내 메시지입니다.', tone: 'info' },
};

/* 11. CodockImage */
export const CodockImage: React.FC<{
  compId?: string;
  src?: string;
  alt?: string;
  height?: number;
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  margin?: number;
}> & { craft?: unknown } = ({
  src = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20width%3D%22600%22%20height%3D%22240%22%20viewBox%3D%220%200%20600%20240%22%3E%3Crect%20width%3D%22600%22%20height%3D%22240%22%20fill%3D%22%23111827%22/%3E%3Ctext%20x%3D%2250%25%22%20y%3D%2250%25%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20fill%3D%22%2322D3EE%22%20font-family%3D%22sans-serif%22%20font-size%3D%2224%22%3ECodock%20Image%3C/text%3E%3C/svg%3E',
  alt = 'image',
  height = 180,
  radius = 10,
  borderWidth = 1,
  borderColor = '#1F2937',
  margin = 0,
}) => {
  const {
    connectors: { connect, drag },
    actions: { setProp },
    selected,
    hovered,
  } = useNode((node) => ({
    selected: node.events.selected,
    hovered: node.events.hovered,
  }));
  const resolvedSrc = toSafeImgSrc(useResolvedAssetUrl(src)) || toSafeImgSrc(src);

  return (
    <img
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      src={resolvedSrc}
      alt={alt}
      className={nodeClass(selected, hovered)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(ASSET_DRAG_MIME)) e.preventDefault();
      }}
      onDrop={(e) => {
        const dropped = readDroppedAssetRef(e);
        if (dropped && (dropped.kind === 'image' || dropped.kind === 'background')) {
          e.preventDefault();
          e.stopPropagation();
          setProp((p: Record<string, unknown>) => {
            p.src = dropped.ref;
          });
        }
      }}
      style={{
        width: '100%',
        height: `${height}px`,
        margin: margin ? `${margin}px 0` : undefined,
        objectFit: 'cover',
        borderRadius: `${radius}px`,
        border: `${borderWidth}px solid ${borderColor}`,
        display: 'block',
      }}
    />
  );
};
CodockImage.craft = {
  displayName: '이미지',
  props: {
    compId: 'img_1',
    src: 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20width%3D%22600%22%20height%3D%22240%22%20viewBox%3D%220%200%20600%20240%22%3E%3Crect%20width%3D%22600%22%20height%3D%22240%22%20fill%3D%22%23111827%22/%3E%3Ctext%20x%3D%2250%25%22%20y%3D%2250%25%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20fill%3D%22%2322D3EE%22%20font-family%3D%22sans-serif%22%20font-size%3D%2224%22%3ECodock%20Image%3C/text%3E%3C/svg%3E',
    alt: 'image',
    height: 180,
    radius: 10,
  },
};

/* 12. CodockInput */
export const CodockInput: React.FC<{
  compId?: string;
  placeholder?: string;
  inputType?: string;
  defaultValue?: string;
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  margin?: number;
}> & { craft?: unknown } = ({
  compId,
  placeholder = '여기에 입력...',
  inputType = 'text',
  defaultValue = '',
  radius = 8,
  borderWidth = 1,
  borderColor = '#334155',
  margin = 0,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  return (
    <input
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      name={compId || 'codock_input'}
      type={inputType}
      readOnly
      value={defaultValue}
      placeholder={placeholder}
      aria-label={placeholder || compId || '입력창'}
      className={nodeClass(selected, hovered)}
      style={{
        background: '#0F172A',
        color: '#F8FAFC',
        border: `${borderWidth}px solid ${borderColor}`,
        borderRadius: `${radius}px`,
        padding: '10px 12px',
        margin: margin ? `${margin}px 0` : undefined,
        width: '100%',
      }}
    />
  );
};
CodockInput.craft = {
  displayName: '입력창',
  props: { compId: 'input_1', placeholder: '여기에 입력...', inputType: 'text', defaultValue: '' },
};

/* 13. CodockTextarea */
export const CodockTextarea: React.FC<{
  compId?: string;
  placeholder?: string;
  rows?: number;
  defaultValue?: string;
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  margin?: number;
}> & { craft?: unknown } = ({
  compId,
  placeholder = '긴 내용을 입력하세요...',
  rows = 3,
  defaultValue = '',
  radius = 8,
  borderWidth = 1,
  borderColor = '#334155',
  margin = 0,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  return (
    <textarea
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      name={compId || 'codock_textarea'}
      readOnly
      rows={rows}
      value={defaultValue}
      placeholder={placeholder}
      aria-label={placeholder || compId || '메모장'}
      className={nodeClass(selected, hovered)}
      style={{
        background: '#0F172A',
        color: '#F8FAFC',
        border: `${borderWidth}px solid ${borderColor}`,
        borderRadius: `${radius}px`,
        padding: '10px 12px',
        margin: margin ? `${margin}px 0` : undefined,
        width: '100%',
        resize: 'none',
      }}
    />
  );
};
CodockTextarea.craft = {
  displayName: '메모장',
  props: { compId: 'memo_1', placeholder: '긴 내용을 입력하세요...', rows: 3, defaultValue: '' },
};

/* 14. CodockSwitch */
export const CodockSwitch: React.FC<{
  compId?: string;
  label?: string;
  checked?: boolean;
  margin?: number;
}> & { craft?: unknown } = ({ label = '알림 켜기', checked = true, margin = 0 }) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  return (
    <label
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        cursor: 'pointer',
        padding: '4px 0',
        margin: margin ? `${margin}px 0` : undefined,
      }}
    >
      <input name={label || 'codock_switch'} type="checkbox" readOnly checked={checked} style={{ width: 16, height: 16, accentColor: '#0D99FF' }} />
      <span>{label}</span>
    </label>
  );
};
CodockSwitch.craft = {
  displayName: '토글 스위치',
  props: { compId: 'switch_1', label: '알림 켜기', checked: true },
};

/* 15. CodockSelect */
export const CodockSelect: React.FC<{
  compId?: string;
  options?: string;
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  margin?: number;
}> & { craft?: unknown } = ({
  compId,
  options = '1교시,2교시,3교시,4교시',
  radius = 8,
  borderWidth = 1,
  borderColor = '#334155',
  margin = 0,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  const items = parseSelectOptionItems(options);
  return (
    <select
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      name={compId || 'codock_select'}
      aria-label={compId || '드롭다운'}
      className={nodeClass(selected, hovered)}
      style={{
        background: '#0F172A',
        color: '#F8FAFC',
        border: `${borderWidth}px solid ${borderColor}`,
        borderRadius: `${radius}px`,
        padding: '10px 12px',
        margin: margin ? `${margin}px 0` : undefined,
        width: '100%',
      }}
    >
      {items.map((o, idx) => (
        <option key={`${idx}-${o}`} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
};
CodockSelect.craft = {
  displayName: '드롭다운',
  props: { compId: 'select_1', options: '1교시,2교시,3교시,4교시' },
};

/* 16. CodockStat (KPI Card) */
export const CodockStat: React.FC<{
  compId?: string;
  label?: string;
  value?: string;
  color?: string;
  background?: string;
  radius?: number;
  padding?: number;
  borderWidth?: number;
  borderColor?: string;
}> & { craft?: unknown } = ({
  label = '오늘의 출석',
  value = '28명',
  color = '#22D3EE',
  background = '#0F172A',
  radius = 12,
  padding = 14,
  borderWidth = 1,
  borderColor = '#1E293B',
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{
        background,
        border: `${borderWidth}px solid ${borderColor}`,
        borderRadius: `${radius}px`,
        padding: `${padding}px 16px`,
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        flex: 1,
        minWidth: '140px',
      }}
    >
      <span style={{ fontSize: '12px', color: '#94A3B8', fontWeight: 600 }}>{label}</span>
      <strong style={{ fontSize: '26px', fontWeight: 800, color }}>{value}</strong>
    </div>
  );
};
CodockStat.craft = {
  displayName: 'KPI 수치',
  props: { compId: 'stat_1', label: '오늘의 출석', value: '28명', color: '#22D3EE' },
};

/* 17. CodockProgress */
export const CodockProgress: React.FC<{
  compId?: string;
  label?: string;
  value?: number;
  color?: string;
  margin?: number;
}> & { craft?: unknown } = ({ label = '진행률', value = 65, color = '#3B82F6', margin = 0 }) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useCraftNode();

  const pct = clampProgressPercent(value);
  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={nodeClass(selected, hovered)}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        width: '100%',
        margin: margin ? `${margin}px 0` : undefined,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', fontWeight: 600 }}>
        <span>{label}</span>
        <span style={{ color: '#22D3EE' }}>{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
        style={{ height: '10px', background: '#1E293B', borderRadius: '999px', overflow: 'hidden' }}
      >
        <div style={{ width: `${pct}%`, height: '100%', background: color, borderRadius: '999px' }} />
      </div>
    </div>
  );
};
CodockProgress.craft = {
  displayName: '진행률 바',
  props: { compId: 'progress_1', label: '진행률', value: 65, color: '#3B82F6' },
};

export const CODOCK_CRAFT_RESOLVER = {
  PageContainer,
  CardBox,
  RowBox,
  ColumnBox,
  DividerBox,
  SpacerBox,
  CodockText,
  CodockButton,
  CodockBadge,
  CodockAlert,
  CodockImage,
  CodockInput,
  CodockTextarea,
  CodockSwitch,
  CodockSelect,
  CodockStat,
  CodockProgress,
  FreeCanvas,
  FreeItem,
};

export const EMPTY_CANVAS_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

export const STARTER_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 16 },
    displayName: '페이지 (Root)',
    custom: {},
    hidden: false,
    nodes: ['node_header', 'node_stats', 'node_card'],
    linkedNodes: {},
  },
  node_header: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'header_row', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['node_badge', 'node_title'],
    linkedNodes: {},
  },
  node_badge: {
    type: { resolvedName: 'CodockBadge' },
    isCanvas: false,
    props: { compId: 'badge_status', text: 'CODOCK APP', color: '#3B82F6' },
    displayName: '배지',
    custom: {},
    parent: 'node_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_title', text: '빠른 메모 & 카운터', fontSize: 22, bold: true, color: '#F8FAFC', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'node_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_stats: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_stats', gap: 12, align: 'stretch', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['node_stat_1', 'node_stat_2'],
    linkedNodes: {},
  },
  node_stat_1: {
    type: { resolvedName: 'CodockStat' },
    isCanvas: false,
    props: { compId: 'stat_count', label: '저장 횟수', value: '0회', color: '#22D3EE' },
    displayName: 'KPI 수치',
    custom: {},
    parent: 'node_stats',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_stat_2: {
    type: { resolvedName: 'CodockStat' },
    isCanvas: false,
    props: { compId: 'stat_time', label: '마지막 업데이트', value: '대기 중', color: '#10B981' },
    displayName: 'KPI 수치',
    custom: {},
    parent: 'node_stats',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_main', title: '빠른 메모 작성', padding: 18, background: '#111827', radius: 14 },
    displayName: '카드',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['node_input', 'node_btn_row', 'node_status'],
    linkedNodes: {},
  },
  node_input: {
    type: { resolvedName: 'CodockInput' },
    isCanvas: false,
    props: { compId: 'input_notice', placeholder: '메모 내용을 입력하세요...', inputType: 'text', defaultValue: '' },
    displayName: '입력창',
    custom: {},
    parent: 'node_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_btn_row: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'row_btns', gap: 10, align: 'center', justify: 'flex-start' },
    displayName: '가로 행',
    custom: {},
    parent: 'node_card',
    hidden: false,
    nodes: ['node_btn', 'node_btn_copy'],
    linkedNodes: {},
  },
  node_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_save', label: '저장하기', variant: 'primary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'node_btn_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_btn_copy: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_copy', label: '클립보드 복사', variant: 'secondary', fullWidth: false },
    displayName: '버튼',
    custom: {},
    parent: 'node_btn_row',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_status: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_result', text: '저장된 내용이 여기에 표시됩니다.', fontSize: 14, bold: false, color: '#94A3B8', align: 'left' },
    displayName: '텍스트',
    custom: {},
    parent: 'node_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});
