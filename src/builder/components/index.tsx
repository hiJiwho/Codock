import React from 'react';
import { useNode } from '@craftjs/core';

/* 1. PageContainer (Canvas Root) */
export interface PageContainerProps {
  background?: string;
  padding?: number;
  gap?: number;
  children?: React.ReactNode;
}

export const PageContainer: React.FC<PageContainerProps> & { craft?: unknown } = ({
  background = '#0A0D14',
  padding = 20,
  gap = 12,
  children,
}) => {
  const {
    connectors: { connect, drag },
    selected,
  } = useNode((node) => ({ selected: node.events.selected }));

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={selected ? 'craft-node-selected' : ''}
      style={{
        background,
        padding: `${padding}px`,
        display: 'flex',
        flexDirection: 'column',
        gap: `${gap}px`,
        minHeight: '520px',
        width: '100%',
      }}
    >
      {children}
    </div>
  );
};

PageContainer.craft = {
  displayName: 'PageContainer',
  props: { background: '#0A0D14', padding: 20, gap: 12 },
  rules: { canDrag: () => false },
};

/* 2. RowBox */
export interface RowBoxProps {
  compId?: string;
  gap?: number;
  align?: string;
  children?: React.ReactNode;
}

export const RowBox: React.FC<RowBoxProps> & { craft?: unknown } = ({
  gap = 12,
  align = 'center',
  children,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useNode((node) => ({ selected: node.events.selected, hovered: node.events.hovered }));

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={selected ? 'craft-node-selected' : hovered ? 'craft-node-hover' : ''}
      style={{
        display: 'flex',
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: `${gap}px`,
        alignItems: align,
        minHeight: '44px',
        padding: '6px',
        borderRadius: '8px',
        border: '1px dashed rgba(148,163,184,0.2)',
      }}
    >
      {children}
    </div>
  );
};

RowBox.craft = {
  displayName: 'RowBox',
  props: { compId: 'row_1', gap: 12, align: 'center' },
};

/* 3. ColumnBox */
export interface ColumnBoxProps {
  compId?: string;
  gap?: number;
  children?: React.ReactNode;
}

export const ColumnBox: React.FC<ColumnBoxProps> & { craft?: unknown } = ({
  gap = 10,
  children,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useNode((node) => ({ selected: node.events.selected, hovered: node.events.hovered }));

  return (
    <div
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={selected ? 'craft-node-selected' : hovered ? 'craft-node-hover' : ''}
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minWidth: '140px',
        gap: `${gap}px`,
        minHeight: '56px',
        padding: '8px',
        borderRadius: '8px',
        border: '1px dashed rgba(148,163,184,0.2)',
      }}
    >
      {children}
    </div>
  );
};

ColumnBox.craft = {
  displayName: 'ColumnBox',
  props: { compId: 'col_1', gap: 10 },
};

/* 4. CardBox */
export interface CardBoxProps {
  compId?: string;
  title?: string;
  padding?: number;
  children?: React.ReactNode;
}

export const CardBox: React.FC<CardBoxProps> & { craft?: unknown } = ({
  title = '카드 제목',
  padding = 16,
  children,
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useNode((node) => ({ selected: node.events.selected, hovered: node.events.hovered }));

  return (
    <section
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={selected ? 'craft-node-selected' : hovered ? 'craft-node-hover' : ''}
      style={{
        background: '#111827',
        border: '1px solid #1F2937',
        borderRadius: '12px',
        padding: `${padding}px`,
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        minHeight: '72px',
      }}
    >
      {title && <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#22D3EE' }}>{title}</h3>}
      {children}
    </section>
  );
};

CardBox.craft = {
  displayName: 'CardBox',
  props: { compId: 'card_1', title: '카드 제목', padding: 16 },
};

/* 5. CodockText */
export interface CodockTextProps {
  compId?: string;
  text?: string;
  fontSize?: number;
  bold?: boolean;
  color?: string;
}

export const CodockText: React.FC<CodockTextProps> & { craft?: unknown } = ({
  text = '텍스트를 입력하세요',
  fontSize = 15,
  bold = false,
  color = '#F1F5F9',
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useNode((node) => ({ selected: node.events.selected, hovered: node.events.hovered }));

  return (
    <p
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={selected ? 'craft-node-selected' : hovered ? 'craft-node-hover' : ''}
      style={{ fontSize: `${fontSize}px`, fontWeight: bold ? 700 : 400, color, lineHeight: 1.5 }}
    >
      {text}
    </p>
  );
};

CodockText.craft = {
  displayName: 'CodockText',
  props: { compId: 'txt_1', text: '텍스트를 입력하세요', fontSize: 15, bold: false, color: '#F1F5F9' },
};

/* 6. CodockButton */
export interface CodockButtonProps {
  compId?: string;
  label?: string;
  variant?: 'primary' | 'secondary' | 'danger';
}

export const CodockButton: React.FC<CodockButtonProps> & { craft?: unknown } = ({
  label = '실행 버튼',
  variant = 'primary',
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useNode((node) => ({ selected: node.events.selected, hovered: node.events.hovered }));

  const bg =
    variant === 'danger' ? '#EF4444' : variant === 'secondary' ? '#1E293B' : '#3B82F6';
  const border = variant === 'secondary' ? '1px solid #334155' : 'none';

  return (
    <button
      type="button"
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={selected ? 'craft-node-selected' : hovered ? 'craft-node-hover' : ''}
      style={{
        padding: '10px 18px',
        borderRadius: '8px',
        background: bg,
        border,
        color: '#FFFFFF',
        fontWeight: 600,
        cursor: 'pointer',
        width: 'fit-content',
      }}
    >
      {label}
    </button>
  );
};

CodockButton.craft = {
  displayName: 'CodockButton',
  props: { compId: 'btn_1', label: '실행 버튼', variant: 'primary' },
};

/* 7. CodockInput */
export interface CodockInputProps {
  compId?: string;
  placeholder?: string;
  inputType?: string;
  defaultValue?: string;
}

export const CodockInput: React.FC<CodockInputProps> & { craft?: unknown } = ({
  placeholder = '여기에 입력...',
  inputType = 'text',
  defaultValue = '',
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useNode((node) => ({ selected: node.events.selected, hovered: node.events.hovered }));

  return (
    <input
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      type={inputType}
      readOnly
      value={defaultValue}
      placeholder={placeholder}
      className={selected ? 'craft-node-selected' : hovered ? 'craft-node-hover' : ''}
      style={{
        background: '#0F172A',
        color: '#F8FAFC',
        border: '1px solid #334155',
        borderRadius: '8px',
        padding: '10px 12px',
        width: '100%',
      }}
    />
  );
};

CodockInput.craft = {
  displayName: 'CodockInput',
  props: { compId: 'input_1', placeholder: '여기에 입력...', inputType: 'text', defaultValue: '' },
};

/* 8. CodockBadge */
export interface CodockBadgeProps {
  compId?: string;
  text?: string;
  color?: string;
}

export const CodockBadge: React.FC<CodockBadgeProps> & { craft?: unknown } = ({
  text = 'BO-DOCK',
  color = '#3B82F6',
}) => {
  const {
    connectors: { connect, drag },
    selected,
    hovered,
  } = useNode((node) => ({ selected: node.events.selected, hovered: node.events.hovered }));

  return (
    <span
      ref={(ref) => {
        if (ref) connect(drag(ref));
      }}
      className={selected ? 'craft-node-selected' : hovered ? 'craft-node-hover' : ''}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '3px 10px',
        borderRadius: '999px',
        fontSize: '12px',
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
  displayName: 'CodockBadge',
  props: { compId: 'badge_1', text: 'BO-DOCK', color: '#3B82F6' },
};

export const CODOCK_CRAFT_RESOLVER = {
  PageContainer,
  RowBox,
  ColumnBox,
  CardBox,
  CodockText,
  CodockButton,
  CodockInput,
  CodockBadge,
};

export const STARTER_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: 'PageContainer',
    custom: {},
    hidden: false,
    nodes: ['node_header', 'node_card'],
    linkedNodes: {},
  },
  node_header: {
    type: { resolvedName: 'RowBox' },
    isCanvas: true,
    props: { compId: 'header_row', gap: 10, align: 'center' },
    displayName: 'RowBox',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['node_badge', 'node_title'],
    linkedNodes: {},
  },
  node_badge: {
    type: { resolvedName: 'CodockBadge' },
    isCanvas: false,
    props: { compId: 'badge_status', text: 'BO-DOCK MODULE', color: '#3B82F6' },
    displayName: 'CodockBadge',
    custom: {},
    parent: 'node_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_title: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_title', text: '학급 알림장 & 카운터', fontSize: 22, bold: true, color: '#F8FAFC' },
    displayName: 'CodockText',
    custom: {},
    parent: 'node_header',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_card: {
    type: { resolvedName: 'CardBox' },
    isCanvas: true,
    props: { compId: 'card_main', title: '빠른 공지 작성', padding: 18 },
    displayName: 'CardBox',
    custom: {},
    parent: 'ROOT',
    hidden: false,
    nodes: ['node_input', 'node_btn', 'node_status'],
    linkedNodes: {},
  },
  node_input: {
    type: { resolvedName: 'CodockInput' },
    isCanvas: false,
    props: { compId: 'input_notice', placeholder: '오늘의 공지사항을 입력하세요...', inputType: 'text', defaultValue: '' },
    displayName: 'CodockInput',
    custom: {},
    parent: 'node_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_btn: {
    type: { resolvedName: 'CodockButton' },
    isCanvas: false,
    props: { compId: 'btn_save', label: '공지 저장하기', variant: 'primary' },
    displayName: 'CodockButton',
    custom: {},
    parent: 'node_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
  node_status: {
    type: { resolvedName: 'CodockText' },
    isCanvas: false,
    props: { compId: 'txt_result', text: '저장된 공지가 여기에 표시됩니다.', fontSize: 14, bold: false, color: '#94A3B8' },
    displayName: 'CodockText',
    custom: {},
    parent: 'node_card',
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});
