import React, { useEffect, useId, useRef } from 'react';
import { isChunkLoadError, resetFailedLazyModules } from '../utils/lazyWithRetry';
import { useModalA11y } from '../utils/useModalA11y';
import { redactErrorText } from '../utils/errorRedaction';
import { useBackdropDismiss } from '../utils/useBackdropDismiss';

export const MAX_PANEL_MANUAL_RETRIES = 3;

export interface PanelErrorBoundaryProps {
  panelName: string;
  resetKey?: string | number;
  fallbackActionLabel?: string;
  onFallbackAction?: () => void;
  asModal?: boolean;
  children: React.ReactNode;
}

interface PanelErrorBoundaryState {
  error: Error | null;
  retryNonce: number;
  retryCount: number;
}

function ModalErrorBackdrop({
  panelName,
  titleId,
  descId,
  onClose,
  children,
}: {
  panelName: string;
  titleId: string;
  descId: string;
  onClose?: () => void;
  children: React.ReactNode;
}): React.ReactElement {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(dialogRef, () => {
    onClose?.();
  }, true);
  const backdropProps = useBackdropDismiss(() => onClose?.(), Boolean(onClose));

  return (
    <div
      className="modal-backdrop"
      {...backdropProps}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        data-testid={`panel-error-boundary-${panelName}`}
        style={{ outline: 'none', maxWidth: 440, width: '100%' }}
      >
        {children}
      </div>
    </div>
  );
}

function InlineErrorAlert({
  panelName,
  titleId,
  descId,
  children,
}: {
  panelName: string;
  titleId: string;
  descId: string;
  children: React.ReactNode;
}): React.ReactElement {
  const alertRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const prevFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    try {
      alertRef.current?.focus();
    } catch {
      // Ignore focus errors in headless environments
    }
    return () => {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      const shouldRestore =
        !active ||
        active === document.body ||
        active === alertRef.current ||
        Boolean(alertRef.current?.contains(active));
      if (shouldRestore && prevFocus && prevFocus !== document.body && prevFocus.isConnected && prevFocus !== alertRef.current) {
        try {
          prevFocus.focus();
        } catch {
          // Ignore focus restore errors
        }
      }
    };
  }, []);

  return (
    <div
      ref={alertRef}
      tabIndex={-1}
      role="alert"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid={`panel-error-boundary-${panelName}`}
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        minHeight: 0,
        outline: 'none',
        background: 'var(--bg-root, #F8FAFC)',
        color: 'var(--text-primary, #0F172A)',
      }}
    >
      {children}
    </div>
  );
}

function PanelErrorFallbackView({
  panelName,
  error,
  retryCount,
  asModal,
  fallbackActionLabel,
  onRetry,
  onReload,
  onFallbackAction,
}: {
  panelName: string;
  error: Error;
  retryCount: number;
  asModal?: boolean;
  fallbackActionLabel?: string;
  onRetry: () => void;
  onReload: () => void;
  onFallbackAction?: () => void;
}): React.ReactElement {
  const titleId = useId();
  const descId = useId();
  const chunkErr = isChunkLoadError(error);
  const retryExhausted = retryCount >= MAX_PANEL_MANUAL_RETRIES;
  const showReload = chunkErr || retryCount >= 1;

  const card = (
    <div
      style={{
        maxWidth: 440,
        width: '100%',
        background: 'var(--bg-panel, #FFFFFF)',
        border: '1px solid var(--border, #E2E8F0)',
        borderRadius: 14,
        padding: 20,
        boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
      }}
    >
      <div id={titleId} style={{ fontSize: 15, fontWeight: 800, marginBottom: 6, color: '#DC2626' }}>
        {chunkErr
          ? `${panelName} 모듈을 불러오지 못했습니다`
          : `${panelName} 패널에서 오류가 발생했습니다`}
      </div>
      <p
        id={descId}
        style={{
          fontSize: 12.5,
          color: 'var(--text-secondary, #475569)',
          marginBottom: 10,
          lineHeight: 1.5,
          overflowWrap: 'anywhere',
        }}
      >
        {chunkErr
          ? '네트워크 연결이 불안정하거나 새 버전이 배포되어 필요한 화면 파일(청크)을 불러올 수 없습니다. 다시 시도하거나 페이지를 새로고침해 주세요.'
          : redactErrorText(String(error.message || '')) || '예기치 않은 렌더링 오류가 발생했습니다.'}
      </p>
      {retryExhausted && (
        <p
          style={{
            fontSize: 11.5,
            color: '#B45309',
            marginBottom: 10,
            lineHeight: 1.45,
          }}
        >
          최대 재시도 횟수({MAX_PANEL_MANUAL_RETRIES}회)에 도달했습니다. 페이지를 새로고침하거나 다른 패널로 이동해 주세요.
        </p>
      )}
      {showReload && (
        <p
          style={{
            fontSize: 11.5,
            color: 'var(--text-muted, #64748B)',
            marginBottom: 12,
            lineHeight: 1.45,
          }}
        >
          새로고침 전 자동 저장 상태를 확인해 주세요. 저장되지 않은 편집 내용은 유실될 수 있습니다.
        </p>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={retryExhausted}
          title={retryExhausted ? '재시도 횟수 한도에 도달했습니다. 페이지를 새로고침해 주세요.' : '패널을 다시 불러옵니다.'}
          onClick={onRetry}
        >
          {retryCount > 0 ? `다시 시도 (${retryCount}/${MAX_PANEL_MANUAL_RETRIES})` : '다시 시도'}
        </button>
        {showReload && (
          <button type="button" className="btn btn-cyan" onClick={onReload}>
            페이지 새로고침
          </button>
        )}
        {fallbackActionLabel && onFallbackAction && (
          <button type="button" className="btn" onClick={onFallbackAction}>
            {fallbackActionLabel}
          </button>
        )}
      </div>
    </div>
  );

  if (asModal) {
    return (
      <ModalErrorBackdrop
        panelName={panelName}
        titleId={titleId}
        descId={descId}
        onClose={onFallbackAction}
      >
        {card}
      </ModalErrorBackdrop>
    );
  }

  return (
    <InlineErrorAlert panelName={panelName} titleId={titleId} descId={descId}>
      {card}
    </InlineErrorAlert>
  );
}

/**
 * Isolates render-time and lazy chunk load crashes inside an individual studio
 * panel or modal so the rest of Codock Studio remains usable and recoverable.
 */
export class PanelErrorBoundary extends React.Component<
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState
> {
  state: PanelErrorBoundaryState = { error: null, retryNonce: 0, retryCount: 0 };
  private retryInFlight = false;

  static getDerivedStateFromError(error: Error): Partial<PanelErrorBoundaryState> {
    const raw: unknown = error;
    if (raw instanceof Error) {
      const safeMsg = redactErrorText(String(raw.message || ''));
      if (safeMsg === raw.message) return { error: raw };
      const redacted = new Error(safeMsg);
      if (raw.name) redacted.name = raw.name;
      return { error: redacted };
    }
    let msg = '예기치 않은 렌더링 오류가 발생했습니다.';
    if (typeof raw === 'string' && raw.trim()) {
      msg = raw;
    } else if (raw && typeof raw === 'object' && typeof (raw as { message?: unknown }).message === 'string') {
      msg = (raw as { message: string }).message || msg;
    } else if (raw !== null && raw !== undefined) {
      try {
        const s = String(raw);
        if (s && s !== '[object Object]') msg = s;
      } catch {
        // null-prototype object
      }
    }
    msg = redactErrorText(msg) || '예기치 않은 렌더링 오류가 발생했습니다.';
    const normalized = new Error(msg);
    if (raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string') {
      normalized.name = (raw as { name: string }).name;
    }
    return { error: normalized };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.retryInFlight = false;
    try {
      console.error(
        `[PanelErrorBoundary:${this.props.panelName}]`,
        redactErrorText(error?.message || String(error)),
        info.componentStack
      );
    } catch {
      console.error(
        `[PanelErrorBoundary:${this.props.panelName}]`,
        '알 수 없는 오류',
        info.componentStack
      );
    }
  }

  componentDidUpdate(prevProps: PanelErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey) {
      this.retryInFlight = false;
      if (this.state.error) {
        try {
          if (isChunkLoadError(this.state.error)) {
            resetFailedLazyModules();
          }
        } catch {
          // Do not block resetKey recovery if cache reset throws
        }
        this.setState((prev) => ({
          error: null,
          retryCount: 0,
          retryNonce: prev.retryNonce + 1,
        }));
      } else if (this.state.retryCount > 0) {
        this.setState({ retryCount: 0 });
      }
    }
  }

  componentWillUnmount(): void {
    this.retryInFlight = false;
    if (this.state.error && isChunkLoadError(this.state.error)) {
      try {
        resetFailedLazyModules();
      } catch {
        // Do not throw during unmount cleanup if cache reset fails
      }
    }
  }

  private handleRetry = (): void => {
    // CDK-R50-03 / CDK-R51-04 / CDK-R52-05: guard rapid double-clicks & cap before chunk-only lazy reset,
    // and always release retryInFlight if a synchronous error occurs before setState commits.
    if (this.retryInFlight || this.state.retryCount >= MAX_PANEL_MANUAL_RETRIES) return;
    this.retryInFlight = true;
    try {
      try {
        if (this.state.error && isChunkLoadError(this.state.error)) {
          resetFailedLazyModules();
        }
      } catch {
        // Do not block retry recovery if cache reset throws
      }
      this.setState(
        (prev) => {
          if (prev.retryCount >= MAX_PANEL_MANUAL_RETRIES) {
            this.retryInFlight = false;
            return prev;
          }
          return {
            error: null,
            retryNonce: prev.retryNonce + 1,
            retryCount: prev.retryCount + 1,
          };
        },
        () => {
          this.retryInFlight = false;
        },
      );
    } catch (err) {
      this.retryInFlight = false;
      throw err;
    }
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
    }
  };

  private handleFallbackAction = (): void => {
    this.retryInFlight = false;
    if (this.state.error && isChunkLoadError(this.state.error)) {
      try {
        resetFailedLazyModules();
      } catch {
        // Do not block fallback action if cache reset throws
      }
    }
    this.setState((prev) => ({
      error: null,
      retryCount: 0,
      retryNonce: prev.retryNonce + 1,
    }));
    try {
      this.props.onFallbackAction?.();
    } catch {
      // Do not crash fallback recovery if callback throws
    }
  };

  render(): React.ReactNode {
    if (this.state.error) {
      const { panelName, fallbackActionLabel, onFallbackAction, asModal } = this.props;
      return (
        <PanelErrorFallbackView
          panelName={panelName}
          error={this.state.error}
          retryCount={this.state.retryCount}
          asModal={asModal}
          fallbackActionLabel={fallbackActionLabel}
          onRetry={this.handleRetry}
          onReload={this.handleReload}
          onFallbackAction={onFallbackAction ? this.handleFallbackAction : undefined}
        />
      );
    }
    return <React.Fragment key={this.state.retryNonce}>{this.props.children}</React.Fragment>;
  }
}

export function PanelLoadingFallback({ label }: { label: string }): React.ReactElement {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        minHeight: 120,
        height: '100%',
        fontSize: 12.5,
        color: 'var(--text-muted, #64748B)',
      }}
    >
      {label}
    </div>
  );
}

export function ModalLoadingFallback({
  label,
  onClose,
}: {
  label: string;
  onClose?: () => void;
}): React.ReactElement {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(dialogRef, () => {
    onClose?.();
  }, true);
  const backdropProps = useBackdropDismiss(() => onClose?.(), Boolean(onClose));

  return (
    <div
      className="modal-backdrop"
      {...backdropProps}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-busy="true"
        aria-label={label}
        style={{
          background: 'var(--bg-panel, #FFFFFF)',
          border: '1px solid var(--border, #E2E8F0)',
          borderRadius: 12,
          padding: '18px 22px',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          fontSize: 13,
          color: 'var(--text-secondary, #475569)',
          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
          outline: 'none',
        }}
      >
        <span role="status" aria-live="polite">{label}</span>
        {onClose && (
          <button type="button" className="btn btn-sm" onClick={onClose}>
            닫기
          </button>
        )}
      </div>
    </div>
  );
}
