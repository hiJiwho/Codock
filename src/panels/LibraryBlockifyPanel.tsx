import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  LIBRARY_COMMON_PAIRS,
  blockifyCatalogItem,
  blockifyFromQuery,
  buildCommonPairBlockify,
  formatBlockJson,
  listLibraryCatalog,
  type BlockifyResult,
} from '../../sdk/library-blockify';
import { getStudioModeDescriptor, type StudioMode } from '../../sdk/studio-mode';
import { useModalA11y } from '../utils/useModalA11y';
import { useBackdropDismiss } from '../utils/useBackdropDismiss';

export interface LibraryBlockifyPanelProps {
  open: boolean;
  studioMode: StudioMode;
  onClose: () => void;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard permission denied / insecure context — UI simply reports failure.
    return false;
  }
}

/**
 * Round 79 — "라이브러리 → 블록" instant blockify panel (UI basis).
 * Searches the offline npm/pub.dev catalog, or accepts `npm:<pkg>` / `pub.dev:<pkg>` /
 * `common:<pair>` queries, and shows the generated block JSON, manifest JSON and code snippet.
 */
export const LibraryBlockifyPanel: React.FC<LibraryBlockifyPanelProps> = ({ open, studioMode, onClose }) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [sdkId, setSdkId] = useState('');
  const [result, setResult] = useState<BlockifyResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useModalA11y(dialogRef, onClose, open);
  const backdropProps = useBackdropDismiss(onClose, open);

  useEffect(() => {
    if (!open) {
      setCopiedKey(null);
    }
  }, [open]);

  if (!open) return null;

  const modeDesc = getStudioModeDescriptor(studioMode);
  const catalogItems = listLibraryCatalog(studioMode);
  const options = sdkId.trim() ? { sdkId: sdkId.trim() } : {};

  const runQuery = (raw: string) => {
    setCopiedKey(null);
    setResult(blockifyFromQuery(raw, options));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runQuery(query);
  };

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    setCopiedKey(ok ? key : `fail:${key}`);
  };

  return (
    <div className="modal-backdrop" {...backdropProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-blockify-title"
        className="modal-card library-blockify-panel"
        data-testid="codock-library-blockify-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <h2 id="library-blockify-title" style={{ fontSize: 16, fontWeight: 800 }}>
              라이브러리 → 블록 (즉석 블록화)
            </h2>
            <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              {modeDesc.label} · {modeDesc.packageManager} · 오프라인 카탈로그 기준 · 결과 블록은{' '}
              <code>codock-sdk.json</code>의 <code>blocks[]</code>에 붙여넣으면 바로 사용할 수 있습니다.
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} title="닫기 (Esc)" aria-label="즉석 블록화 닫기">
            <X size={14} />
          </button>
        </div>

        <form className="library-blockify-search" onSubmit={handleSubmit} style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          <input
            id="library-blockify-query"
            name="libraryBlockifyQuery"
            type="text"
            className="field-input"
            data-testid="codock-library-blockify-query"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="npm:axios · pub.dev:http · common:format-date · 또는 라이브러리 검색"
            aria-label="라이브러리 이름 또는 패키지 입력"
            style={{ flex: '1 1 260px', minWidth: 0 }}
          />
          <input
            id="library-blockify-sdk-id"
            name="libraryBlockifySdkId"
            type="text"
            className="field-input"
            data-testid="codock-library-blockify-sdk-id"
            value={sdkId}
            onChange={(e) => setSdkId(e.target.value)}
            placeholder="SDK ID (선택 · 예: my-sdk)"
            aria-label="SDK ID (선택)"
            style={{ flex: '0 1 170px', minWidth: 0 }}
          />
          <button type="submit" className="btn btn-primary btn-sm" data-testid="codock-library-blockify-submit">
            블록 만들기
          </button>
        </form>

        <div className="library-blockify-chips" aria-label="빠른 선택">
          <div className="library-blockify-chip-row">
            <span className="library-blockify-chip-label">공통 쌍</span>
            {LIBRARY_COMMON_PAIRS.map((pair) => (
              <button
                key={pair.id}
                type="button"
                className="library-blockify-chip"
                data-testid={`codock-library-pair-${pair.id}`}
                onClick={() => {
                  setQuery(`common:${pair.id}`);
                  runQuery(`common:${pair.id}`);
                }}
                title={pair.description}
              >
                {pair.title}
              </button>
            ))}
          </div>
          <div className="library-blockify-chip-row">
            <span className="library-blockify-chip-label">{modeDesc.shortLabel} 라이브러리</span>
            {catalogItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="library-blockify-chip"
                data-testid={`codock-library-item-${item.id}`}
                onClick={() => {
                  setCopiedKey(null);
                  setQuery(item.id);
                  setResult(blockifyCatalogItem(item.id, options));
                }}
                title={item.description}
              >
                {item.packageName} · {item.blockKey}
              </button>
            ))}
          </div>
        </div>

        {result && (
          <div className="library-blockify-result" data-testid="codock-library-blockify-result">
            {!result.ok && (
              <div className="library-blockify-error" role="alert">
                {result.error}
                {result.candidates && result.candidates.length > 0 && (
                  <div className="library-blockify-candidates">
                    {result.candidates.map((candidate) => (
                      <button
                        key={candidate.id}
                        type="button"
                        className="library-blockify-chip"
                        data-testid={`codock-library-candidate-${candidate.id}`}
                        onClick={() => {
                          setCopiedKey(null);
                          setResult(blockifyCatalogItem(candidate.id, options));
                        }}
                      >
                        {candidate.title} · {candidate.blockKey} ({candidate.studioMode})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {result.ok && result.block && result.manifest && (
              <>
                <div className="library-blockify-meta">
                  <span className="drive-status-pill synced">
                    {result.block.platform === 'common'
                      ? '공통 블록 (Web ↔ Flutter 자동 변환)'
                      : result.block.platform === 'web'
                        ? 'Web 전용 (Flutter에서 숨김)'
                        : 'Flutter 전용 (Web에서 숨김)'}
                  </span>
                  <span className="library-blockify-block-type">{result.block.type}</span>
                  {result.notes.map((note) => (
                    <span key={note} className="library-blockify-note">
                      {note}
                    </span>
                  ))}
                </div>

                <div className="library-blockify-columns">
                  <section className="library-blockify-section">
                    <div className="library-blockify-section-head">
                      <strong>블록 정의 (JSON)</strong>
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid="codock-library-copy-block"
                        onClick={() => void handleCopy('block', formatBlockJson(result.block))}
                      >
                        {copiedKey === 'block' ? '복사됨' : copiedKey === 'fail:block' ? '복사 실패' : '블록 JSON 복사'}
                      </button>
                    </div>
                    <pre className="library-blockify-pre">{formatBlockJson(result.block)}</pre>
                  </section>

                  <section className="library-blockify-section">
                    <div className="library-blockify-section-head">
                      <strong>매니페스트 (codock-sdk.json)</strong>
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid="codock-library-copy-manifest"
                        onClick={() => void handleCopy('manifest', formatBlockJson(result.manifest))}
                      >
                        {copiedKey === 'manifest' ? '복사됨' : copiedKey === 'fail:manifest' ? '복사 실패' : '매니페스트 복사'}
                      </button>
                    </div>
                    <pre className="library-blockify-pre">{formatBlockJson(result.manifest)}</pre>
                  </section>
                </div>

                {(result.snippets ?? []).map((snippet, index) => (
                  <section key={`${snippet.language}-${index}`} className="library-blockify-section">
                    <div className="library-blockify-section-head">
                      <strong>코드 스니펫 · {snippet.language === 'dart' ? 'Flutter (Dart)' : 'Web (TypeScript)'}</strong>
                      <button
                        type="button"
                        className="btn btn-sm"
                        data-testid={`codock-library-copy-snippet-${snippet.language}`}
                        onClick={() => void handleCopy(`snippet-${index}`, snippet.code)}
                      >
                        {copiedKey === `snippet-${index}` ? '복사됨' : copiedKey === `fail:snippet-${index}` ? '복사 실패' : '스니펫 복사'}
                      </button>
                    </div>
                    <pre className="library-blockify-pre">{snippet.code}</pre>
                  </section>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
