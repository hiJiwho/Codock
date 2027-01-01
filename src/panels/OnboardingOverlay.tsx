import React, { useRef, useState } from 'react';
import { useModalA11y } from '../utils/useModalA11y';
import { useBackdropDismiss } from '../utils/useBackdropDismiss';
import { ArrowLeft, ArrowRight, Blocks, CheckCircle2, Layout, Play, Sparkles, X } from 'lucide-react';

import { hasCompletedOnboarding, markOnboardingCompleted } from './onboardingStorage';
// Persists onboarding completion in localStorage via ./onboardingStorage
export const ONBOARDING_STORAGE_KEY = 'codock_onboarding_completed';
export { hasCompletedOnboarding, markOnboardingCompleted };

export interface OnboardingStepSpec {
  id: 'canvas' | 'blocks' | 'run-export';
  stepNumber: number;
  title: string;
  subtitle: string;
  description: string;
  tip: string;
  accent: string;
  badgeBg: string;
}

export const ONBOARDING_STEPS: readonly OnboardingStepSpec[] = [
  {
    id: 'canvas',
    stepNumber: 1,
    title: '1. 캔버스에서 화면 꾸미기',
    subtitle: 'UI 설계 · 드래그 & 드롭',
    description:
      '왼쪽 컴포넌트 팔레트에서 버튼, 텍스트, 입력창, 카드를 끌어다 놓아 앱 화면을 자유롭게 구성하세요.',
    tip: '오른쪽 인스펙터에서 UI ID(예: btn_save, txt_result)와 색상·크기를 바로 바꿀 수 있습니다.',
    accent: '#2563EB',
    badgeBg: '#DBEAFE',
  },
  {
    id: 'blocks',
    stepNumber: 2,
    title: '2. 블록으로 동작 붙이기',
    subtitle: '블록 코딩 · TS 자동 변환',
    description:
      '블록 코딩 탭에 기본 스타터 블록(앱 시작 → 토스트 "안녕하세요")이 미리 놓여 있습니다. 블록을 클릭하면 자동으로 이어집니다.',
    tip: '블록 코딩만, 직접 코드 타이핑만, AI 바이브 코딩(선택) 세 모드 모두 AI 없이도 독립적으로 작업하고 내보낼 수 있습니다.',
    accent: '#7C3AED',
    badgeBg: '#EDE9FE',
  },
  {
    id: 'run-export',
    stepNumber: 3,
    title: '3. 실행/내보내기',
    subtitle: '라이브 실행 · .BDM / 웹 배포',
    description:
      '상단의 실행(▶) 버튼으로 새 창에서 앱을 바로 테스트하고, Export 버튼으로 Bo-dock 모듈(.web.BDM)이나 배포 번들을 생성하세요.',
    tip: '브라우저에서는 작업 내용이 자동으로 로컬 저장되며, 원할 때 Google Drive로 백업할 수 있습니다.',
    accent: '#047857',
    badgeBg: '#D1FAE5',
  },
];

interface OnboardingOverlayProps {
  onComplete: () => void;
  onSkip: () => void;
  onStepChange?: (stepIndex: number) => void;
}

export const OnboardingOverlay: React.FC<OnboardingOverlayProps> = ({
  onComplete,
  onSkip,
  onStepChange,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const current = ONBOARDING_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === ONBOARDING_STEPS.length - 1;

  const goToStep = (next: number) => {
    const clamped = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, next));
    setStepIndex(clamped);
    onStepChange?.(clamped);
  };

  const settledRef = useRef(false);

  const handleFinish = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    markOnboardingCompleted();
    onComplete();
  };

  const handleSkip = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    markOnboardingCompleted();
    onSkip();
  };

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  useModalA11y(dialogRef, handleSkip);
  const backdropProps = useBackdropDismiss(handleSkip);

  const renderIcon = (id: OnboardingStepSpec['id']) => {
    if (id === 'canvas') return <Layout size={26} color="#FFFFFF" />;
    if (id === 'blocks') return <Blocks size={26} color="#FFFFFF" />;
    return <Play size={26} color="#FFFFFF" />;
  };

  return (
    <div
      className="modal-backdrop"
      data-testid="codock-onboarding-modal"
      data-onboarding-backdrop="true"
      style={{ zIndex: 1300 }}
      {...backdropProps}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-dialog-title"
        tabIndex={-1}
        className="modal-card onboarding-modal-card"
        data-onboarding-redesign="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="onboarding-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span
              role="progressbar"
              aria-label="온보딩 진행 단계"
              aria-valuemin={1}
              aria-valuemax={ONBOARDING_STEPS.length}
              aria-valuenow={stepIndex + 1}
              aria-valuetext={`${stepIndex + 1} / ${ONBOARDING_STEPS.length} — ${current.title}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '4px 10px',
                borderRadius: 999,
                background: current.badgeBg,
                color: current.accent,
                fontSize: 11.5,
                fontWeight: 800,
              }}
            >
              <Sparkles size={12} /> 첫 실행 가이드 · {stepIndex + 1} / {ONBOARDING_STEPS.length}
            </span>
          </div>
          <button
            type="button"
            data-testid="codock-onboarding-skip"
            className="btn btn-sm"
            onClick={handleSkip}
            title="온보딩 건너뛰기"
            aria-label="온보딩 건너뛰기"
            style={{
              background: 'transparent',
              border: '1px solid #E2E8F0',
              color: '#64748B',
              fontWeight: 700,
            }}
          >
            건너뛰기 <X size={13} />
          </button>
        </div>

        {/* Step Progress Tabs */}
        <div
          role="tablist"
          aria-label="온보딩 단계"
          className="onboarding-tablist onboarding-step-nav"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            let nextIndex = -1;
            if (e.key === 'ArrowRight') {
              nextIndex = (stepIndex + 1) % ONBOARDING_STEPS.length;
            } else if (e.key === 'ArrowLeft') {
              nextIndex = (stepIndex - 1 + ONBOARDING_STEPS.length) % ONBOARDING_STEPS.length;
            } else if (e.key === 'Home') {
              nextIndex = 0;
            } else if (e.key === 'End') {
              nextIndex = ONBOARDING_STEPS.length - 1;
            }
            if (nextIndex >= 0) {
              e.preventDefault();
              goToStep(nextIndex);
              tabRefs.current[nextIndex]?.focus();
            }
          }}
        >
          {ONBOARDING_STEPS.map((step, idx) => {
            const active = idx === stepIndex;
            const done = idx < stepIndex;
            return (
              <button
                key={step.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={`onboarding-step-tab-${step.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="onboarding-step-tabpanel"
                tabIndex={active ? 0 : -1}
                data-testid={`codock-onboarding-step-tab-${idx + 1}`}
                onClick={() => goToStep(idx)}
                style={{
                  padding: '8px 10px',
                  borderRadius: 12,
                  border: active ? `2px solid ${step.accent}` : '1px solid #E2E8F0',
                  background: active ? step.badgeBg : done ? '#F8FAFC' : '#FFFFFF',
                  color: active ? step.accent : '#475569',
                  fontSize: 11.5,
                  fontWeight: active ? 800 : 700,
                  cursor: 'pointer',
                  textAlign: 'left',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {done ? (
                  <CheckCircle2 size={13} color="#059669" />
                ) : (
                  <span
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 999,
                      background: active ? step.accent : '#E2E8F0',
                      color: active ? '#FFFFFF' : '#475569',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 10.5,
                      fontWeight: 800,
                      flexShrink: 0,
                    }}
                  >
                    {step.stepNumber}
                  </span>
                )}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {step.title.replace(/^\d+\.\s*/, '')}
                </span>
              </button>
            );
          })}
        </div>

        {/* Active Step Card */}
        <div
          id="onboarding-step-tabpanel"
          role="tabpanel"
          aria-labelledby={`onboarding-step-tab-${current.id}`}
          aria-label={`온보딩 ${current.stepNumber}단계`}
          data-testid={`codock-onboarding-step-${current.stepNumber}`}
          className="onboarding-step-panel"
          style={{
            padding: 20,
            borderRadius: 16,
            background: '#F8FAFC',
            border: '1px solid #E2E8F0',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div
              className="onboarding-step-icon"
              style={{
                width: 52,
                height: 52,
                borderRadius: 16,
                background: current.accent,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                boxShadow: '0 8px 20px rgba(15, 23, 42, 0.14)',
              }}
            >
              {renderIcon(current.id)}
            </div>
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: current.accent }}>
                {current.subtitle}
              </div>
              <h2 id="onboarding-dialog-title" style={{ fontSize: 19, fontWeight: 900, margin: '2px 0 0', color: '#0F172A' }}>
                {current.title}
              </h2>
            </div>
          </div>

          <p className="onboarding-step-description" style={{ fontSize: 13.5, color: '#334155', lineHeight: 1.6, margin: 0 }}>
            {current.description}
          </p>

          <div
            className="onboarding-tip"
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              fontSize: 12,
              color: '#475569',
              lineHeight: 1.5,
            }}
          >
            💡 <strong>팁:</strong> {current.tip}
          </div>

          <div className="onboarding-step-ribbon" aria-hidden="true">
            {ONBOARDING_STEPS.map((step, index) => (
              <div className={`onboarding-ribbon-item${index === stepIndex ? ' is-current' : index < stepIndex ? ' is-done' : ''}`} key={step.id}>
                <span className="onboarding-ribbon-mark">{index < stepIndex ? '✓' : String(index + 1).padStart(2, '0')}</span>
                <span>{step.subtitle}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Footer Controls */}
        <div className="onboarding-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="codock-onboarding-prev"
            className="btn btn-sm"
            disabled={isFirst}
            onClick={() => goToStep(stepIndex - 1)}
            aria-label="이전 단계"
              title={isFirst ? '첫 번째 단계입니다.' : '이전 단계로 이동'}
            style={{ opacity: isFirst ? 0.45 : 1 }}
          >
            <ArrowLeft size={13} /> 이전
          </button>

          <div style={{ display: 'flex', gap: 8 }}>
            {!isLast ? (
              <button
                type="button"
                data-testid="codock-onboarding-next"
                className="btn btn-primary"
                onClick={() => goToStep(stepIndex + 1)}
                aria-label="다음 단계"
                style={{ padding: '9px 18px', fontWeight: 800 }}
              >
                다음 단계 <ArrowRight size={14} />
              </button>
            ) : (
              <button
                type="button"
                data-testid="codock-onboarding-finish"
                className="btn btn-primary"
                onClick={handleFinish}
                aria-label="온보딩 완료하고 시작하기"
                style={{ padding: '9px 18px', fontWeight: 800, background: '#059669', borderColor: '#047857' }}
              >
                <CheckCircle2 size={14} /> 시작하기
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
