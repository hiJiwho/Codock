import React, { useEffect } from 'react';
import { isChunkLoadError } from '../utils/lazyWithRetry';
import { isEscapeKey } from '../utils/useModalA11y';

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
}

/**
 * Isolates render-time and lazy chunk load crashes inside an individual studio
 * panel or modal so the rest of Codock Studio remains usable and recoverable.
 */
export class PanelErrorBoundary extends React.Component<
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState
> {
  state: PanelErrorBoundaryState = { error: null, retryNonce: 0 };

  static getDerivedStateFromError(error: Error): Partial<PanelErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[PanelErrorBoundary:${this.props.panelName}]`, error, info.componentStack);
  }

  componentDidUpdate(prevProps: PanelErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleRetry = (): void => {
    this.setState((prev) => ({ error: null, retryNonce: prev.retryNonce + 1 }));
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
    }
  };

  render(): React.ReactNode {
    if (this.state.error) {
      const { panelName, fallbackActionLabel, onFallbackAction, asModal } = this.props;
      const chunkErr = isChunkLoadError(this.state.error);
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
          <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 6, color: '#DC2626' }}>
            {chunkErr
              ? `${panelName} 모듈을 불러오지 못했습니다`
              : `${panelName} 패널에서 오류가 발생했습니다`}
          </div>
          <p
            style={{
              fontSize: 12.5,
              color: 'var(--text-secondary, #475569)',
              marginBottom: 14,
              lineHeight: 1.5,
            }}
          >
            {chunkErr
              ? '네트워크 연결이 불안정하거나 새 버전이 배포되어 이전 청크를 불러올 수 없습니다. 다시 시도하거나 페이지를 새로고침해 주세요.'
              : this.state.error.message || '예기치 않은 렌더링 오류가 발생했습니다.'}
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={this.handleRetry}>
              패널 다시 시도
            </button>
            {chunkErr && (
              <button type="button" className="btn btn-cyan" onClick={this.handleReload}>
                페이지 새로고침
              </button>
            )}
            {fallbackActionLabel && onFallbackAction && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  this.setState({ error: null });
                  onFallbackAction();
                }}
              >
                {fallbackActionLabel}
              </button>
            )}
          </div>
        </div>
      );

      if (asModal) {
        return (
          <div
            className="modal-backdrop"
            role="alertdialog"
            aria-modal="true"
            aria-label={`${panelName} 오류`}
            data-testid={`panel-error-boundary-${panelName}`}
            onClick={(e) => {
              if (e.target === e.currentTarget && onFallbackAction) {
                this.setState({ error: null });
                onFallbackAction();
              }
            }}
          >
            {card}
          </div>
        );
      }

      return (
        <div
          role="alert"
          data-testid={`panel-error-boundary-${panelName}`}
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            minHeight: 0,
            background: 'var(--bg-root, #F8FAFC)',
            color: 'var(--text-primary, #0F172A)',
          }}
        >
          {card}
        </div>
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
  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (isEscapeKey(e)) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-busy="true"
      aria-label={label}
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div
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
