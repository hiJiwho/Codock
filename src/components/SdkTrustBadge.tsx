import React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  buildTrustBadgeViewModel,
  type PackageTrustEvaluation,
  type TrustBadgeViewModel,
} from '../../sdk/sdk-trust-policy';

export interface SdkTrustBadgeProps {
  trust: PackageTrustEvaluation;
  compact?: boolean;
  className?: string;
}

/**
 * S4 — SDK Trust Badge component.
 *
 * Displays either:
 *  - "공식 검증됨" for official 1st-party starters verified via the official registry allowlist
 *  - "미검증" for all 3rd-party, demoted, or unverified packages
 *
 * Security & a11y:
 *  - Exposes explicit `role="status"` and descriptive `aria-label`
 *  - Pure React text rendering (no raw HTML injection)
 */
export const SdkTrustBadge: React.FC<SdkTrustBadgeProps> = ({ trust, compact = false, className }) => {
  const vm: TrustBadgeViewModel = buildTrustBadgeViewModel(trust);
  const isVerified = vm.tone === 'verified';

  const baseStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: compact ? 4 : 6,
    padding: compact ? '2px 7px' : '3px 9px',
    borderRadius: 999,
    fontSize: compact ? 11 : 12,
    fontWeight: 600,
    lineHeight: 1.3,
    whiteSpace: 'nowrap',
    border: isVerified ? '1px solid #059669' : '1px solid #D97706',
    backgroundColor: isVerified ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.16)',
    color: isVerified ? '#065F46' : '#92400E',
  };

  return (
    <span
      role="status"
      aria-label={vm.ariaLabel}
      title={vm.title}
      data-testid={vm.testId}
      data-sdk-verified={vm.verified ? 'true' : 'false'}
      data-sdk-demoted={vm.demoted ? 'true' : 'false'}
      className={className}
      style={baseStyle}
    >
      {isVerified ? (
        <ShieldCheck size={compact ? 12 : 14} aria-hidden="true" />
      ) : (
        <ShieldAlert size={compact ? 12 : 14} aria-hidden="true" />
      )}
      <span>{vm.label}</span>
    </span>
  );
};

export default SdkTrustBadge;
