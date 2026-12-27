/**
 * src/components/DevicePickerModal.tsx
 * Track 68 (CDK-R95-02) — Electron device picker modal (serial / usb / bluetooth / hid).
 *
 * Main process pushes a sanitized `device:pickerOpen` payload over the preload bridge
 * (`window.codockElectron.device.picker.onOpen`). The modal shows the candidate list
 * (micro:bit / SPIKE Prime / Arduino 등), lets the user pick one device or cancel, and reports
 * the answer back with `device.picker.select(requestId, deviceId)` / `device.picker.cancel(requestId)`.
 *
 * Behaviour / accessibility:
 *  - role="dialog" aria-modal="true" aria-labelledby / aria-describedby
 *  - useModalA11y: Tab/Shift+Tab focus trap, Escape cancels, focus restored on close
 *  - useBackdropDismiss: click on the backdrop cancels (drag-from-inside never closes)
 *  - listbox of role="option" buttons: ArrowUp/ArrowDown/Home/End move focus, Space marks,
 *    Enter selects + connects, single click selects, double click selects + connects
 *  - countdown → auto close (+ idempotent main cancel) at the main-process deadline; main
 *    always resolves the pending picker on its own timer even if this window is gone
 *  - Korean-only user messages; reason codes map to fixed safe strings (never echoed raw)
 *  - re-receiving `device:pickerOpen` with the same requestId refreshes the list in place
 */
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bluetooth, Cable, Check, Keyboard, Loader2, Usb, X } from 'lucide-react';
import { useModalA11y } from '../utils/useModalA11y';
import { useBackdropDismiss } from '../utils/useBackdropDismiss';
import {
  closeDevicePicker,
  createDevicePickerState,
  devicePickerErrorForReason,
  formatDevicePickerCountdown,
  getDevicePickerKindMeta,
  handleDevicePickerKey,
  isDevicePickerSubmittable,
  markDevicePickerError,
  markDevicePickerSubmitting,
  openDevicePickerRequest,
  pickerRemainingMs,
  sanitizeDevicePickerOpenPayload,
  selectDevicePickerCandidate,
  type DevicePickerKind,
  type DevicePickerSelectionResult,
  type DevicePickerState,
} from './devicePickerModel';

function DeviceKindIcon({ kind }: { kind: DevicePickerKind }) {
  if (kind === 'usb') return <Usb size={22} aria-hidden="true" />;
  if (kind === 'bluetooth') return <Bluetooth size={22} aria-hidden="true" />;
  if (kind === 'hid') return <Keyboard size={22} aria-hidden="true" />;
  return <Cable size={22} aria-hidden="true" />;
}

function getDevicePickerBridge() {
  return typeof window !== 'undefined' ? window.codockElectron?.device?.picker : undefined;
}

export const DevicePickerModal: React.FC = () => {
  const [state, setState] = useState<DevicePickerState>(() => createDevicePickerState());
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  /* ── main → renderer: device:pickerOpen subscription ───────────────────── */
  useEffect(() => {
    const bridge = getDevicePickerBridge();
    if (!bridge || typeof bridge.onOpen !== 'function') return;
    const unsubscribe = bridge.onOpen((raw) => {
      // Re-sanitize in the renderer too — never trust an IPC payload blindly.
      const payload = sanitizeDevicePickerOpenPayload(raw, Date.now());
      if (!payload) return;
      setNowTick(Date.now());
      setState((prev) => openDevicePickerRequest(prev, payload, Date.now()));
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  /* ── action handlers ─────────────────────────────────────────────────── */
  const handleCancel = () => {
    const request = state.request;
    if (!request || state.phase === 'submitting') return;
    setState(closeDevicePicker(state));
    const bridge = getDevicePickerBridge();
    if (bridge && typeof bridge.cancel === 'function') {
      try {
        void Promise.resolve(bridge.cancel(request.requestId)).catch(() => undefined);
      } catch {
        // main auto-cancels on its own deadline even if this message is lost
      }
    }
  };

  const submitSelection = (deviceIdArg?: string) => {
    const request = state.request;
    if (!request || state.phase === 'submitting') return;
    const deviceId = deviceIdArg ?? state.selectedId;
    if (!deviceId) return;
    const deviceIndex = request.devices.findIndex((device) => device.id === deviceId);
    if (deviceIndex < 0) {
      setState(markDevicePickerError(state, devicePickerErrorForReason('device-not-offered')));
      return;
    }
    const bridge = getDevicePickerBridge();
    if (!bridge || typeof bridge.select !== 'function') {
      setState(markDevicePickerError(state, devicePickerErrorForReason('bridge-unavailable')));
      return;
    }
    const requestId = request.requestId;
    setState(
      markDevicePickerSubmitting({
        ...state,
        selectedId: deviceId,
        activeIndex: deviceIndex,
        error: null,
      }),
    );
    let pending: Promise<DevicePickerSelectionResult | undefined>;
    try {
      pending = Promise.resolve(bridge.select(requestId, deviceId));
    } catch {
      setState((prev) =>
        prev.request?.requestId === requestId
          ? markDevicePickerError(prev, devicePickerErrorForReason('unknown'))
          : prev,
      );
      return;
    }
    void pending
      .then((result) => {
        if (result && result.ok) {
          setState((prev) => (prev.request?.requestId === requestId ? closeDevicePicker(prev) : prev));
          return;
        }
        const reason = result && typeof result.reason === 'string' ? result.reason : 'unknown';
        if (reason === 'request-not-active') {
          // Expired or already resolved in main — don't leave a dead dialog on screen.
          setState((prev) => (prev.request?.requestId === requestId ? closeDevicePicker(prev) : prev));
          return;
        }
        setState((prev) =>
          prev.request?.requestId === requestId
            ? markDevicePickerError(prev, devicePickerErrorForReason(reason))
            : prev,
        );
      })
      .catch(() => {
        setState((prev) =>
          prev.request?.requestId === requestId
            ? markDevicePickerError(prev, devicePickerErrorForReason('unknown'))
            : prev,
        );
      });
  };

  /* ── countdown → close at the main-process deadline ──────────────────── */
  const activeRequestId = state.request?.requestId ?? null;
  const activeExpiresAt = state.request?.expiresAt ?? null;
  useEffect(() => {
    if (!activeRequestId || activeExpiresAt === null) return;
    setNowTick(Date.now());
    const interval = window.setInterval(() => setNowTick(Date.now()), 500);
    const remaining = pickerRemainingMs(activeExpiresAt, Date.now());
    const localTimer = window.setTimeout(() => {
      // Main cancels on its own timer at the same deadline; sending cancel here is idempotent
      // and closes the dialog early if the renderer clock is ahead of main's.
      const bridge = getDevicePickerBridge();
      if (bridge && typeof bridge.cancel === 'function') {
        try {
          void Promise.resolve(bridge.cancel(activeRequestId)).catch(() => undefined);
        } catch {
          // ignore
        }
      }
      setState((prev) => (prev.request?.requestId === activeRequestId ? closeDevicePicker(prev) : prev));
    }, remaining + 150);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(localTimer);
    };
  }, [activeRequestId, activeExpiresAt]);

  /* ── focus management: keep keyboard focus on the active option ──────── */
  const requestIdForFocus = state.request?.requestId ?? null;
  const activeIndexForFocus = state.activeIndex;
  const deviceCountForFocus = state.request?.devices.length ?? 0;
  useEffect(() => {
    if (!requestIdForFocus) return;
    const target = deviceCountForFocus > 0 ? optionRefs.current[activeIndexForFocus] : dialogRef.current;
    if (target && typeof target.focus === 'function') {
      try {
        target.focus();
      } catch {
        // ignore non-focusable fallback in headless/test environments
      }
    }
  }, [requestIdForFocus, activeIndexForFocus, deviceCountForFocus]);

  /* ── a11y (must run unconditionally) ─────────────────────────────────── */
  const dialogOpen = Boolean(state.request);
  useModalA11y(dialogRef, handleCancel, dialogOpen);
  const backdropProps = useBackdropDismiss(handleCancel, dialogOpen && state.phase !== 'submitting');

  if (!state.request) return null;

  const request = state.request;
  const meta = getDevicePickerKindMeta(request.kind);
  const submitting = state.phase === 'submitting';
  const devices = request.devices;
  const selectedId = state.selectedId;
  const remainingMs = pickerRemainingMs(request.expiresAt, Math.max(nowTick, Date.now()));
  const countdownLabel = formatDevicePickerCountdown(remainingMs);
  const canSubmit = isDevicePickerSubmittable(state);

  const focusOption = (idx: number) => {
    setState((prev) => {
      if (!prev.request) return prev;
      const length = prev.request.devices.length;
      if (length <= 0) return prev;
      const clamped = Math.min(Math.max(idx, 0), length - 1);
      if (clamped === prev.activeIndex) return prev;
      return { ...prev, activeIndex: clamped };
    });
  };

  const onListKeyDown = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const result = handleDevicePickerKey(state, e.key);
    if (!result.handled) return;
    e.preventDefault();
    e.stopPropagation();
    if (result.cancel) {
      handleCancel();
      return;
    }
    if (result.submit) {
      const id = result.state.selectedId;
      if (id) submitSelection(id);
      return;
    }
    if (result.state !== state) setState(result.state);
  };

  return (
    <div
      className="modal-backdrop device-picker-backdrop"
      data-testid="device-picker-backdrop"
      style={{ zIndex: 1360 }}
      {...backdropProps}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="device-picker-title"
        aria-describedby="device-picker-desc"
        aria-busy={submitting}
        className="modal-card device-picker-modal"
        data-testid="device-picker-modal"
        data-device-picker-kind={request.kind}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="device-picker-header">
          <div className={`device-picker-kind-icon device-picker-kind-icon--${request.kind}`} aria-hidden="true">
            <DeviceKindIcon kind={request.kind} />
          </div>
          <div className="device-picker-heading">
            <h2 id="device-picker-title" className="device-picker-title">
              {meta.title}
            </h2>
            <p id="device-picker-desc" className="device-picker-desc">
              {meta.description}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm device-picker-close"
            data-testid="device-picker-close"
            aria-label="기기 선택 취소"
            title="취소 (Esc)"
            disabled={submitting}
            onClick={handleCancel}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="device-picker-list-header">
          <span className="device-picker-list-label">{meta.label}</span>
          <span className="device-picker-list-count" aria-label={`후보 기기 ${devices.length}개`}>
            {devices.length}개
          </span>
        </div>

        {devices.length === 0 ? (
          <div className="device-picker-empty" role="status" data-testid="device-picker-empty">
            {meta.emptyText}
          </div>
        ) : (
          <ul
            className="device-picker-list"
            role="listbox"
            aria-label={`${meta.label} 목록`}
            data-testid="device-picker-list"
            onKeyDown={onListKeyDown}
          >
            {devices.map((device, idx) => {
              const isSelected = selectedId === device.id;
              const isActive = state.activeIndex === idx;
              return (
                <li key={device.id} role="none" className="device-picker-item">
                  <button
                    type="button"
                    id={`device-picker-option-${idx}`}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={isActive ? 0 : -1}
                    disabled={submitting}
                    data-testid={`device-picker-option-${idx}`}
                    data-device-id={device.id}
                    className={`device-picker-option${isSelected ? ' is-selected' : ''}${
                      isActive ? ' is-active' : ''
                    }`}
                    onClick={() => setState((prev) => selectDevicePickerCandidate(prev, device.id))}
                    onDoubleClick={() => submitSelection(device.id)}
                    onFocus={() => focusOption(idx)}
                  >
                    <span className="device-picker-radio" aria-hidden="true">
                      {isSelected ? <Check size={13} aria-hidden="true" /> : null}
                    </span>
                    <span className="device-picker-option-text">
                      <span className="device-picker-option-label">{device.label}</span>
                      {device.detail || device.boardHint ? (
                        <span className="device-picker-option-detail">
                          {[device.boardHint, device.detail].filter(Boolean).join(' · ')}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {state.error ? (
          <div className="device-picker-error" role="alert" data-testid="device-picker-error">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{state.error}</span>
          </div>
        ) : null}

        <div className="device-picker-footer">
          <div
            className="device-picker-countdown"
            role="timer"
            aria-live="off"
            data-testid="device-picker-countdown"
          >
            {remainingMs > 0 ? `${countdownLabel} 후 자동 취소` : '시간 초과'}
          </div>
          <div className="device-picker-actions">
            <button
              type="button"
              className="btn btn-sm"
              data-testid="device-picker-cancel"
              disabled={submitting}
              onClick={handleCancel}
            >
              취소
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary device-picker-confirm"
              data-testid="device-picker-confirm"
              disabled={!canSubmit}
              aria-busy={submitting}
              onClick={() => submitSelection()}
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="device-picker-spin" aria-hidden="true" />
                  연결 중…
                </>
              ) : (
                meta.actionLabel
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DevicePickerModal;
