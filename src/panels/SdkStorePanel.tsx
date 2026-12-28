import React, { useMemo, useRef, useState } from 'react';
import { ExternalLink, Package, RefreshCw, Search, X } from 'lucide-react';
import type { RegistryLoadStatus } from '../../sdk/sdk-registry-client';
import {
  buildSdkStoreListItems,
  filterSdkStoreListItems,
  type SdkPackageKind,
  type SdkStoreListItem,
  type SdkStoreListItemInput,
} from '../../sdk/sdk-trust-policy';
import { SdkTrustBadge } from '../components/SdkTrustBadge';
import { useBackdropDismiss } from '../utils/useBackdropDismiss';
import { useModalA11y } from '../utils/useModalA11y';

export interface SdkStorePanelProps {
  open: boolean;
  onClose: () => void;
  packages: readonly SdkStoreListItemInput[];
  fromOfficialRegistry?: boolean;
  status?: RegistryLoadStatus;
  stale?: boolean;
  loading?: boolean;
  onRefresh?: () => void;
  onSelectPackage?: (item: SdkStoreListItem) => void;
}

const STATUS_LABELS: Record<RegistryLoadStatus, string> = {
  fresh: '최신 레지스트리 동기화됨',
  cache: '캐시된 레지스트리 사용 중',
  'stale-cache': '오프라인/지연으로 이전 캐시 표시 중',
  'offline-fallback': '오프라인 번들 스냅샷 표시 중',
  error: '레지스트리를 불러오지 못했습니다',
};

/**
 * S4 — SDK Store List Panel.
 *
 * Displays unified Language (`lang`) and Extension (`ext`) SDK packages with
 * enforced trust badges (`공식 검증됨` vs `미검증`) and allowlisted HTTPS links.
 */
export const SdkStorePanel: React.FC<SdkStorePanelProps> = ({
  open,
  onClose,
  packages,
  fromOfficialRegistry = true,
  status = 'fresh',
  stale = false,
  loading = false,
  onRefresh,
  onSelectPackage,
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [kindFilter, setKindFilter] = useState<'all' | SdkPackageKind>('all');
  const [query, setQuery] = useState('');

  useModalA11y(dialogRef, onClose, open);
  const backdropProps = useBackdropDismiss(onClose, open);

  const items = useMemo(
    () => buildSdkStoreListItems(packages, { fromOfficialRegistry }),
    [packages, fromOfficialRegistry],
  );

  const filteredItems = useMemo(
    () => filterSdkStoreListItems(items, { kind: kindFilter, query }),
    [items, kindFilter, query],
  );

  if (!open) return null;

  return (
    <div className="modal-backdrop" {...backdropProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Codock SDK 스토어"
        className="modal-panel"
        style={{ maxWidth: 780, width: '92vw', maxHeight: '85vh', display: 'flex', flexDirection: 'column', gap: 12, padding: 20 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Package size={20} aria-hidden="true" />
            <h2 style={{ margin: 0, fontSize: 18 }}>Codock SDK 스토어</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                aria-label="레지스트리 새로고침"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 10px' }}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{loading ? '동기화 중...' : '새로고침'}</span>
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="닫기" title="닫기" style={{ padding: 6 }}>
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          role="status"
          aria-live="polite"
          style={{
            fontSize: 12,
            padding: '6px 10px',
            borderRadius: 8,
            backgroundColor: stale ? 'rgba(245, 158, 11, 0.12)' : 'rgba(16, 185, 129, 0.1)',
          }}
        >
          {STATUS_LABELS[status]} · 총 {items.length}개 패키지
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <div style={{ display: 'inline-flex', gap: 4 }} role="tablist" aria-label="SDK 종류 필터">
            {(['all', 'lang', 'ext'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={kindFilter === tab}
                onClick={() => setKindFilter(tab)}
                style={{ padding: '5px 10px', fontWeight: kindFilter === tab ? 700 : 400 }}
              >
                {tab === 'all' ? '전체' : tab === 'lang' ? '언어 SDK (lang)' : '확장 SDK (ext)'}
              </button>
            ))}
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 180 }}>
            <Search size={14} aria-hidden="true" />
            <input
              id="sdk-store-search-input"
              name="sdkStoreSearch"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="SDK 이름, ID, 타깃 검색..."
              aria-label="SDK 검색"
              style={{ flex: 1, padding: '5px 8px' }}
            />
          </label>
        </div>

        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 4 }}>
          {filteredItems.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', fontSize: 13, opacity: 0.75 }}>
              조건에 맞는 SDK 패키지가 없습니다.
            </div>
          ) : (
            filteredItems.map((item) => (
              <article
                key={`${item.kind}:${item.id}`}
                aria-label={`${item.name} (${item.badgeView.label})`}
                style={{
                  border: '1px solid rgba(148, 163, 184, 0.35)',
                  borderRadius: 10,
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong>{item.name}</strong>
                    <code style={{ fontSize: 12 }}>{item.id}@{item.version}</code>
                    <span style={{ fontSize: 11, opacity: 0.75 }}>[{item.kind}]</span>
                    <SdkTrustBadge trust={item.trust} compact />
                    <span
                      aria-label={`플랫폼 경계: ${item.boundaryLabel}`}
                      data-sdk-requires-bodock={item.requiresBodockSdk ? 'true' : 'false'}
                      style={{
                        fontSize: 11,
                        padding: '2px 7px',
                        borderRadius: 999,
                        border: '1px solid rgba(100, 116, 139, 0.4)',
                        backgroundColor: item.requiresBodockSdk
                          ? 'rgba(59, 130, 246, 0.12)'
                          : 'rgba(100, 116, 139, 0.12)',
                      }}
                    >
                      {item.boundaryLabel}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {item.safeDeveloperUrl && (
                      <a
                        href={item.safeDeveloperUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`${item.name} 개발자 저장소 열기`}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}
                      >
                        <span>출처</span>
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    )}
                    {onSelectPackage && (
                      <button
                        type="button"
                        onClick={() => onSelectPackage(item)}
                        aria-label={`${item.name} 선택`}
                        style={{ padding: '4px 10px', fontSize: 12 }}
                      >
                        설치 / 선택
                      </button>
                    )}
                  </div>
                </div>

                {item.description && (
                  <p style={{ margin: 0, fontSize: 13, opacity: 0.88 }}>{item.description}</p>
                )}

                <div style={{ display: 'flex', gap: 12, fontSize: 12, opacity: 0.75, flexWrap: 'wrap' }}>
                  <span>작성자: {item.author}</span>
                  <span>블록: {item.blockCount}개</span>
                  {item.targets.length > 0 && <span>타깃: {item.targets.join(', ')}</span>}
                  {item.requiresLang.length > 0 && <span>필수 언어 SDK: {item.requiresLang.join(', ')}</span>}
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export default SdkStorePanel;
