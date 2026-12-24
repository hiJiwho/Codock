import React from 'react';

export interface PanelErrorBoundaryProps {
  panelName: string;
  resetKey?: string | number;
  fallbackActionLabel?: string;
  onFallbackAction?: () => void;
  children: React.ReactNode;
}

interface PanelErrorBoundaryState {
  error: Error | null;
}

/**
 * Isolates render-time crashes inside an individual studio panel
 * (CraftCanvas, BlocklyWorkspace, CodeEditor, PreviewPane) so the rest of
 * Codock Studio remains usable and users can switch tabs or save their work.
 */
export class PanelErrorBoundary extends React.Component<
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState
> {
  state: PanelErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): PanelErrorBoundaryState {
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
    this.setState({ error: null });
  };

  render(): React.ReactNode {
    if (this.state.error) {
      const { panelName, fallbackActionLabel, onFallbackAction } = this.props;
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
            background: 'var(--bg-subtle, #F8FAFC)',
            color: 'var(--text-primary, #0F172A)',
          }}
        >
          <div
            style={{
              maxWidth: 440,
              width: '100%',
              background: 'var(--surface, #FFFFFF)',
              border: '1px solid var(--border, #E2E8F0)',
              borderRadius: 14,
              padding: 20,
              boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 6, color: '#DC2626' }}>
              {panelName} 패널에서 오류가 발생했습니다
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary, #475569)', marginBottom: 14, lineHeight: 1.5 }}>
              {this.state.error.message || '예기치 않은 렌더링 오류가 발생했습니다.'}
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={this.handleRetry}
              >
                패널 다시 시도
              </button>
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
        </div>
      );
    }
    return this.props.children;
  }
}
