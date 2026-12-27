/**
 * src/components/GitHubUploadModal.tsx
 * Track 70 (CDK-R96-02) — Electron GitHub one-click upload modal.
 *
 * Main process owns the Device Flow state machine + token vault and pushes sanitized
 * snapshots over `github:state` (`window.codockElectron.github.onState`). The modal:
 *  - shows the one-time GitHub device code with one-click copy (and a 「GitHub 열기」 button)
 *  - asks for a repository name (validated + defaulted from the app id) and an optional
 *    `.github/workflows/pages.yml` toggle
 *  - reports upload progress per file and the final repository / PR / Pages links
 *  - only ever displays Korean messages selected from the fixed code→message table
 *
 * Accessibility: role="dialog" aria-modal aria-labelledby/aria-describedby, useModalA11y
 * (Tab trap, Escape closes, focus restored) and useBackdropDismiss (drag-from-inside safe).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Github,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { useModalA11y } from '../utils/useModalA11y';
import { useBackdropDismiss } from '../utils/useBackdropDismiss';
import {
  applyGitHubSnapshot,
  buildGitHubUploadRequest,
  canCloseGitHubUpload,
  canStartGitHubLogin,
  canSubmitGitHubUpload,
  closeGitHubUploadModal,
  createGitHubUploadModalState,
  formatGitHubDuration,
  githubFlowRemainingMs,
  githubPhaseLabelKo,
  githubRepoPreviewUrl,
  githubUploadErrorMessage,
  isGitHubFlowPhase,
  markGitHubCodeCopied,
  openGitHubUploadModal,
  setGitHubLocalError,
  setGitHubRepoName,
  toggleGitHubPagesWorkflow,
  type GitHubUploadModalState,
  type GitHubUploadResponse,
  type GitHubUploadSnapshot,
  type GitHubUploadSourceKind,
} from './githubUploadModel';

export interface GitHubUploadModalProps {
  open: boolean;
  /** Absolute path of the exported `.web.BDM` (or static export folder). */
  sourcePath: string;
  sourceKind?: GitHubUploadSourceKind;
  appName: string;
  appId: string;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

function getGitHubBridge() {
  return typeof window !== 'undefined' ? window.codockElectron?.github : undefined;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy textarea copy
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      document.body.removeChild(ta);
    }
  } catch {
    return false;
  }
}

export const GitHubUploadModal: React.FC<GitHubUploadModalProps> = ({
  open,
  sourcePath,
  sourceKind = 'bdm',
  appName,
  appId,
  onClose,
  onNotify,
}) => {
  const [state, setState] = useState<GitHubUploadModalState>(() => createGitHubUploadModalState());
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  /* ── open/close lifecycle + main → renderer snapshot subscription ──────── */
  useEffect(() => {
    if (!open) {
      setState((prev) => (prev.open ? closeGitHubUploadModal(prev) : prev));
      return;
    }
    setState((prev) => openGitHubUploadModal(prev, { sourcePath, sourceKind, appName, appId }));
    const bridge = getGitHubBridge();
    if (!bridge) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    if (typeof bridge.onState === 'function') {
      unsubscribe = bridge.onState((raw) => {
        if (!active) return;
        setState((prev) => applyGitHubSnapshot(prev, raw));
      });
    }
    try {
      void Promise.resolve(bridge.getState())
        .then((snapshot) => {
          if (!active) return;
          setState((prev) => applyGitHubSnapshot(prev, snapshot));
        })
        .catch(() => {
          if (!active) return;
          setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('bridge-unavailable')));
        });
    } catch {
      setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('bridge-unavailable')));
    }
    return () => {
      active = false;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [open, sourcePath, sourceKind, appName, appId]);

  /* ── countdown ticker while a device code is pending ──────────────────── */
  const activeFlowCode = state.snapshot.flow?.userCode ?? null;
  const activeFlowExpiresAt = state.snapshot.flow?.expiresAt ?? null;
  useEffect(() => {
    if (!state.open || !activeFlowCode || activeFlowExpiresAt === null) return;
    setNowTick(Date.now());
    const interval = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [state.open, activeFlowCode, activeFlowExpiresAt]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const submitUpload = useCallback(
    (current: GitHubUploadModalState) => {
      const request = buildGitHubUploadRequest(current);
      if (!request) return;
      const bridge = getGitHubBridge();
      if (!bridge || typeof bridge.upload !== 'function') {
        setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('bridge-unavailable')));
        return;
      }
      setState((prev) => setGitHubLocalError(prev, null));
      let pending: Promise<GitHubUploadResponse>;
      try {
        pending = Promise.resolve(bridge.upload(request));
      } catch {
        setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('network')));
        return;
      }
      void pending
        .then((res) => {
          if (!res || typeof res !== 'object') {
            setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('unknown')));
            return;
          }
          if (res.ok && res.result) {
            const finalResult = res.result;
            setState((prev) => {
              const patched: GitHubUploadSnapshot = {
                ...prev.snapshot,
                phase: 'done',
                result: finalResult,
                error: null,
                upload: prev.snapshot.upload
                  ? { ...prev.snapshot.upload, done: prev.snapshot.upload.total }
                  : prev.snapshot.upload,
                updatedAt: Date.now(),
              };
              return applyGitHubSnapshot(prev, patched) ?? prev;
            });
            if (typeof onNotify === 'function') {
              onNotify(
                finalResult.mode === 'new-repo'
                  ? 'GitHub 저장소에 앱을 올렸습니다.'
                  : 'GitHub에 Pull Request를 만들었습니다.',
              );
            }
            return;
          }
          const code = typeof res.code === 'string' ? res.code : 'unknown';
          setState((prev) => {
            const patched: GitHubUploadSnapshot = {
              ...prev.snapshot,
              phase: 'error',
              authenticated: code === 'unauthorized' ? false : prev.snapshot.authenticated,
              result: null,
              error: { code, message: githubUploadErrorMessage(code) },
              updatedAt: Date.now(),
            };
            return applyGitHubSnapshot(prev, patched) ?? prev;
          });
        })
        .catch(() => {
          setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('network')));
        });
    },
    [onNotify],
  );

  const handleClose = useCallback(() => {
    const bridge = getGitHubBridge();
    if (state.open && state.snapshot.phase !== 'uploading' && isGitHubFlowPhase(state.snapshot.phase)) {
      if (bridge && typeof bridge.cancelDeviceFlow === 'function') {
        try {
          void Promise.resolve(bridge.cancelDeviceFlow()).catch(() => undefined);
        } catch {
          // main stops polling on its own deadline even if this message is lost
        }
      }
    }
    setState((prev) => closeGitHubUploadModal(prev));
    onClose();
  }, [onClose, state.open, state.snapshot.phase]);

  /* ── a11y hooks (must run unconditionally) ───────────────────────────── */
  const dialogOpen = Boolean(open && state.open);
  const uploading = state.snapshot.phase === 'uploading';
  useModalA11y(dialogRef, handleClose, dialogOpen);
  const backdropProps = useBackdropDismiss(handleClose, dialogOpen && !uploading && canCloseGitHubUpload(state));

  if (!state.open || !open) return null;

  const snap = state.snapshot;
  const flow = snap.flow;
  const flowActive = isGitHubFlowPhase(snap.phase) && flow !== null;
  const remainingMs = flow ? githubFlowRemainingMs(flow.expiresAt, Math.max(nowTick, Date.now())) : 0;
  const countdownLabel = formatGitHubDuration(remainingMs);
  const submitting = uploading;
  const showLoginCta = !snap.authenticated;
  const loginAllowed = canStartGitHubLogin(state);
  const uploadAllowed = canSubmitGitHubUpload(state);
  const closeAllowed = canCloseGitHubUpload(state);
  const progress = snap.upload;

  const handleLogin = () => {
    const bridge = getGitHubBridge();
    if (!bridge || typeof bridge.startDeviceFlow !== 'function') {
      setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('bridge-unavailable')));
      return;
    }
    setState((prev) => setGitHubLocalError(prev, null));
    try {
      void Promise.resolve(bridge.startDeviceFlow())
        .then((snapshot) => setState((prev) => applyGitHubSnapshot(prev, snapshot)))
        .catch(() => setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('network'))));
    } catch {
      setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('network')));
    }
  };

  const handleCancelFlow = () => {
    const bridge = getGitHubBridge();
    if (!bridge || typeof bridge.cancelDeviceFlow !== 'function') return;
    try {
      void Promise.resolve(bridge.cancelDeviceFlow())
        .then((snapshot) => setState((prev) => applyGitHubSnapshot(prev, snapshot)))
        .catch(() => undefined);
    } catch {
      // ignore — main expires the flow on its own deadline
    }
  };

  const handleOpenVerification = () => {
    const bridge = getGitHubBridge();
    if (!bridge || typeof bridge.openVerification !== 'function') {
      setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('open-failed')));
      return;
    }
    try {
      void Promise.resolve(bridge.openVerification())
        .then((res) => {
          if (res && res.ok) return;
          setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage(res?.code ?? 'open-failed')));
        })
        .catch(() => setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('open-failed'))));
    } catch {
      setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('open-failed')));
    }
  };

  const handleCopyCode = async () => {
    if (!flow) return;
    const copied = await copyTextToClipboard(flow.userCode);
    if (!copied) {
      setState((prev) => setGitHubLocalError(prev, '인증 코드를 복사하지 못했습니다. 코드를 직접 선택해 복사해 주세요.'));
      return;
    }
    setState((prev) => markGitHubCodeCopied(prev, flow.userCode));
    if (typeof onNotify === 'function') onNotify('GitHub 인증 코드를 복사했습니다.');
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setState((prev) => markGitHubCodeCopied(prev, null));
    }, 2000);
  };

  const handleLogout = () => {
    const bridge = getGitHubBridge();
    if (!bridge || typeof bridge.logout !== 'function') return;
    setState((prev) => setGitHubLocalError(prev, null));
    try {
      void Promise.resolve(bridge.logout())
        .then((snapshot) => setState((prev) => applyGitHubSnapshot(prev, snapshot)))
        .catch(() => setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('unknown'))));
    } catch {
      setState((prev) => setGitHubLocalError(prev, githubUploadErrorMessage('unknown')));
    }
  };

  return (
    <div
      className="modal-backdrop github-upload-backdrop"
      data-testid="github-upload-backdrop"
      style={{ zIndex: 1420 }}
      {...backdropProps}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="github-upload-title"
        aria-describedby="github-upload-desc"
        aria-busy={submitting}
        className="modal-card github-upload-modal"
        data-testid="github-upload-modal"
        data-github-upload-phase={snap.phase}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="github-upload-header">
          <div className="github-upload-icon" aria-hidden="true">
            <Github size={22} />
          </div>
          <div className="github-upload-heading">
            <h2 id="github-upload-title" className="github-upload-title">
              GitHub로 바로 올리기
            </h2>
            <p id="github-upload-desc" className="github-upload-desc">
              내보낸 웹 앱을 내 GitHub 저장소에 올리고, 원하면 GitHub Pages로 바로 공개합니다.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm github-upload-close"
            data-testid="github-upload-close-x"
            aria-label="GitHub 업로드 창 닫기"
            title="닫기 (Esc)"
            disabled={!closeAllowed}
            onClick={handleClose}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="github-upload-status-row">
          <span
            className={`github-upload-badge github-upload-badge--${snap.phase}`}
            data-testid="github-upload-phase"
            role="status"
            aria-live="polite"
          >
            {githubPhaseLabelKo(snap.phase)}
          </span>
          {snap.authenticated && snap.login ? (
            <span className="github-upload-account" data-testid="github-upload-account">
              @{snap.login}
            </span>
          ) : null}
          <span className="github-upload-storage" data-testid="github-upload-storage">
            {snap.storageMode === 'os-keychain'
              ? '토큰: OS 키체인에 암호화 보관'
              : '토큰: 이번 세션에만 보관 (메모리)'}
          </span>
        </div>

        {flowActive && flow ? (
          <div className="github-upload-flow" data-testid="github-upload-flow">
            <div className="github-upload-flow-label">GitHub 인증 코드</div>
            <div className="github-upload-code-row">
              <code className="github-upload-code" data-testid="github-upload-code" aria-label={`인증 코드 ${flow.userCode}`}>
                {flow.userCode}
              </code>
              <button
                type="button"
                className="btn btn-sm github-upload-copy"
                data-testid="github-upload-copy-code"
                aria-label="인증 코드 복사"
                onClick={() => void handleCopyCode()}
              >
                {state.copied && state.copiedCode === flow.userCode ? (
                  <>
                    <Check size={13} aria-hidden="true" /> 복사됨
                  </>
                ) : (
                  <>
                    <Copy size={13} aria-hidden="true" /> 코드 복사
                  </>
                )}
              </button>
            </div>
            <ol className="github-upload-steps">
              <li>
                「GitHub 열기」를 눌러 브라우저에서 <code>github.com/login/device</code> 페이지를 엽니다.
              </li>
              <li>
                위 인증 코드를 붙여넣고 <strong>Continue</strong>를 누릅니다.
              </li>
              <li>public_repo 권한을 승인하면 자동으로 로그인됩니다.</li>
            </ol>
            <div className="github-upload-flow-footer">
              <div className="github-upload-countdown" role="timer" aria-live="off" data-testid="github-upload-countdown">
                {remainingMs > 0 ? `남은 시간 ${countdownLabel}` : '시간 초과'}
              </div>
              <div className="github-upload-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="github-upload-cancel-flow"
                  onClick={handleCancelFlow}
                >
                  취소
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  data-testid="github-upload-open-verification"
                  onClick={handleOpenVerification}
                >
                  <ExternalLink size={13} aria-hidden="true" /> GitHub 열기
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="github-upload-source" data-testid="github-upload-source">
              <div className="github-upload-source-label">업로드할 내보내기</div>
              <div className="github-upload-source-value">
                {state.sourcePath
                  ? `${state.appName || 'Codock 앱'} · ${state.sourceKind === 'bdm' ? '.web.BDM' : '정적 폴더'}`
                  : '내보낸 웹 번들이 없습니다. 먼저 .web.BDM을 내보내 주세요.'}
              </div>
              <div className="github-upload-source-detail">
                웹 앱 파일 + README.md{state.includePagesWorkflow ? ' + .github/workflows/pages.yml' : ''}
              </div>
            </div>

            <div className="github-upload-field">
              <label htmlFor="github-upload-repo-name" className="github-upload-label">
                GitHub 저장소 이름
              </label>
              <input
                id="github-upload-repo-name"
                name="githubRepoName"
                type="text"
                className="input github-upload-input"
                data-testid="github-upload-repo-name"
                value={state.repoName}
                onChange={(e) => setState((prev) => setGitHubRepoName(prev, e.target.value))}
                placeholder="my-codock-app"
                autoComplete="off"
                spellCheck={false}
                maxLength={100}
                disabled={submitting}
                aria-invalid={state.repoNameError ? true : undefined}
                aria-describedby="github-upload-repo-help"
              />
              <div id="github-upload-repo-help" className="github-upload-help">
                영문·숫자와 점(.), 하이픈(-), 밑줄(_) · 100자 이하 · 미리보기:{' '}
                {githubRepoPreviewUrl(snap.login, state.repoName)}
              </div>
            </div>

            <label className="github-upload-check">
              <input
                type="checkbox"
                data-testid="github-upload-pages-toggle"
                checked={state.includePagesWorkflow}
                disabled={submitting}
                onChange={() => setState((prev) => toggleGitHubPagesWorkflow(prev))}
              />
              <span>.github/workflows/pages.yml 자동 배포 워크플로 추가 (GitHub Pages)</span>
            </label>

            <div className="github-upload-account-row">
              {snap.authenticated ? (
                <>
                  <span className="github-upload-login-ok" data-testid="github-upload-login-ok">
                    <CheckCircle2 size={14} aria-hidden="true" />
                    {snap.login ? `@${snap.login} 계정으로 로그인됨` : 'GitHub 로그인됨'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="github-upload-logout"
                    disabled={submitting}
                    onClick={handleLogout}
                  >
                    로그아웃
                  </button>
                </>
              ) : showLoginCta ? (
                <>
                  <span className="github-upload-login-hint">
                    GitHub 로그인이 필요합니다. 브라우저에서 코드만 승인하면 됩니다.
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm github-upload-login"
                    data-testid="github-upload-login"
                    disabled={!loginAllowed}
                    onClick={handleLogin}
                  >
                    <Github size={14} aria-hidden="true" /> GitHub로 로그인
                  </button>
                </>
              ) : null}
            </div>
          </>
        )}

        {state.repoNameError && !flowActive ? (
          <div className="github-upload-error" role="alert" data-testid="github-upload-repo-error">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{state.repoNameError}</span>
          </div>
        ) : null}
        {snap.error ? (
          <div className="github-upload-error" role="alert" data-testid="github-upload-error">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{githubUploadErrorMessage(snap.error.code)}</span>
          </div>
        ) : null}
        {state.localError ? (
          <div className="github-upload-error" role="alert" data-testid="github-upload-local-error">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{state.localError}</span>
          </div>
        ) : null}

        {submitting && progress ? (
          <div className="github-upload-progress" data-testid="github-upload-progress">
            <div className="github-upload-progress-head">
              <span>
                올리는 중… {progress.total > 0 ? `${progress.done}/${progress.total}` : ''}
              </span>
              {progress.currentPath ? (
                <span className="github-upload-progress-path">{progress.currentPath}</span>
              ) : null}
            </div>
            <div
              className="github-upload-progress-track"
              role="progressbar"
              aria-label="GitHub 업로드 진행률"
              aria-valuemin={0}
              aria-valuemax={Math.max(progress.total, 1)}
              aria-valuenow={progress.done}
            >
              <div
                className="github-upload-progress-bar"
                style={{
                  width: `${
                    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0
                  }%`,
                }}
              />
            </div>
          </div>
        ) : null}

        {snap.phase === 'done' && snap.result ? (
          <div className="github-upload-result" role="status" data-testid="github-upload-result">
            <div className="github-upload-result-title">
              <CheckCircle2 size={16} aria-hidden="true" />
              {snap.result.mode === 'branch-pr'
                ? 'Pull Request를 만들었습니다'
                : 'GitHub 저장소에 올렸습니다'}
            </div>
            <div className="github-upload-result-lines">
              <div>
                저장소:{' '}
                <span className="github-upload-mono">{snap.result.repoUrl.replace(/^https:\/\//, '')}</span>
              </div>
              {snap.result.mode === 'branch-pr' ? (
                <div>
                  브랜치 <code>{snap.result.branch}</code> · 검토 후 Merge하면 기본 브랜치에 반영됩니다.
                </div>
              ) : null}
              {snap.result.pagesUrl ? (
                <div>
                  GitHub Pages:{' '}
                  <span className="github-upload-mono">{snap.result.pagesUrl.replace(/^https:\/\//, '')}</span>{' '}
                  <span className="github-upload-result-note">(Actions 배포가 끝나면 열립니다 · 1~2분)</span>
                </div>
              ) : null}
              <div className="github-upload-result-note">파일 {snap.result.files}개 업로드 완료</div>
            </div>
            <div className="github-upload-result-links">
              <a
                className="btn btn-sm"
                href={snap.result.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="github-upload-open-repo"
              >
                <ExternalLink size={13} aria-hidden="true" /> 저장소 열기
              </a>
              {snap.result.prUrl ? (
                <a
                  className="btn btn-sm btn-primary"
                  href={snap.result.prUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="github-upload-open-pr"
                >
                  <ExternalLink size={13} aria-hidden="true" /> PR 열기
                </a>
              ) : null}
              {snap.result.pagesUrl ? (
                <a
                  className="btn btn-sm"
                  href={snap.result.pagesUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="github-upload-open-pages"
                >
                  <ExternalLink size={13} aria-hidden="true" /> Pages 열기
                </a>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="github-upload-footer">
          <span className="github-upload-footer-note">
            로그인 토큰은 이 PC 밖으로 나가지 않아요 · 강제 push 없음
          </span>
          <div className="github-upload-actions">
            <button
              type="button"
              className="btn btn-sm"
              data-testid="github-upload-close"
              disabled={!closeAllowed}
              onClick={handleClose}
            >
              닫기
            </button>
            {!flowActive ? (
              <button
                type="button"
                className="btn btn-primary btn-sm github-upload-submit"
                data-testid="github-upload-submit"
                disabled={!uploadAllowed}
                aria-busy={submitting}
                onClick={() => submitUpload(state)}
              >
                {submitting ? (
                  <>
                    <Loader2 size={14} className="github-upload-spin" aria-hidden="true" /> 올리는 중…
                  </>
                ) : (
                  <>
                    <Upload size={14} aria-hidden="true" /> GitHub에 올리기
                  </>
                )}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

export default GitHubUploadModal;
