import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Image as ImageIcon,
  Layers,
  Music,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ASSET_MAX_FILE_BYTES,
  ASSET_RECOMMENDED_TOTAL_BYTES,
  BUILTIN_CODOCK_ASSETS,
  formatAssetBytes,
  getAssetUsageSummary,
  isSafeAssetDataUri,
  validateAssetFile,
  type CodockAsset,
  type CodockAssetKind,
} from '../../sdk/asset-utils';

export const CODOCK_ASSET_DRAG_MIME = 'application/x-codock-asset';

interface AssetStudioPanelProps {
  projectId?: string;
  assets: CodockAsset[];
  onChangeAssets: (next: CodockAsset[]) => void;
  /** Apply an image/background asset to the currently selected Image or insert a new Image */
  onApplyAsset?: (asset: CodockAsset, target?: 'image' | 'button-bg' | 'page-bg' | 'new-image') => void;
  onNotify?: (msg: string) => void;
  compact?: boolean;
}

type AssetFilter = 'all' | CodockAssetKind;

function readFileAsDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('파일을 data URI로 변환하지 못했습니다.'));
    };
    reader.onerror = () => reject(reader.error || new Error('파일 읽기 오류'));
    reader.readAsDataURL(file);
  });
}

function makeAssetId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const AssetStudioPanel: React.FC<AssetStudioPanelProps> = ({
  projectId,
  assets,
  onChangeAssets,
  onApplyAsset,
  onNotify,
  compact = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const isMountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);
  const latestAssetsRef = useRef<CodockAsset[]>(assets);
  latestAssetsRef.current = assets;
  const uploadChainRef = useRef<Promise<void>>(Promise.resolve());
  const projectGenRef = useRef<number>(0);
  const presetTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [filter, setFilter] = useState<AssetFilter>('all');
  const [showPresets, setShowPresets] = useState<boolean>(assets.length === 0);
  const [presetTab, setPresetTab] = useState<CodockAssetKind>('image');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const usage = useMemo(() => getAssetUsageSummary(assets), [assets]);
  const usagePercent = Math.min(
    100,
    Math.round((usage.totalBytes / ASSET_RECOMMENDED_TOTAL_BYTES) * 100)
  );

  useEffect(() => {
    projectGenRef.current += 1;
    setUploadError(null);
  }, [projectId]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      if (audioRef.current) {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current = null;
      }
    };
  }, []);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current.src = '';
      audioRef.current = null;
    }
    setPlayingId(null);
  };

  const togglePlayAudio = (asset: CodockAsset) => {
    if (playingId === asset.id) {
      stopAudio();
      return;
    }
    stopAudio();
    if (!isSafeAssetDataUri(asset.dataUri)) {
      setPlayingId(null);
      onNotify?.(`안전하지 않거나 지원하지 않는 오디오 데이터 URI입니다: ${asset.name}`);
      return;
    }
    try {
      const audio = new Audio(asset.dataUri);
      audioRef.current = audio;
      setPlayingId(asset.id);
      audio.onended = () => {
        if (!isMountedRef.current || audioRef.current !== audio) return;
        setPlayingId((cur) => (cur === asset.id ? null : cur));
      };
      audio.onerror = () => {
        if (!isMountedRef.current || audioRef.current !== audio) return;
        setPlayingId((cur) => (cur === asset.id ? null : cur));
        onNotify?.(`효과음 재생 실패: ${asset.name}`);
      };
      void audio.play().catch(() => {
        if (!isMountedRef.current || audioRef.current !== audio) return;
        setPlayingId((cur) => (cur === asset.id ? null : cur));
        onNotify?.('브라우저 자동 재생이 차단되었습니다. 다시 클릭해 주세요.');
      });
    } catch {
      setPlayingId(null);
      onNotify?.(`효과음 미리듣기를 지원하지 않는 환경입니다.`);
    }
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const reqProjectGen = projectGenRef.current;
    const run = async () => {
      if (!isMountedRef.current) return;
      if (projectGenRef.current !== reqProjectGen) return;
      const addedAssets: CodockAsset[] = [];
      const errors: string[] = [];

      for (const file of files) {
        const check = validateAssetFile({
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          existingAssets: [...latestAssetsRef.current, ...addedAssets],
        });
        if (!check.ok || !check.kind || !check.normalizedMime) {
          errors.push(check.error || `${file.name} 업로드 실패`);
          continue;
        }
        try {
          const dataUri = await readFileAsDataUri(file);
          if (!isMountedRef.current) return;
      if (projectGenRef.current !== reqProjectGen) return;
          if (!isSafeAssetDataUri(dataUri)) {
            errors.push(`${file.name}: 허용되지 않거나 안전하지 않은 data URI 형식입니다.`);
            continue;
          }
          const created: CodockAsset = {
            id: makeAssetId(check.kind === 'audio' ? 'sfx' : 'img'),
            name: file.name,
            kind: check.kind,
            mimeType: check.normalizedMime,
            dataUri,
            sizeBytes: file.size,
            createdAt: Date.now(),
          };
          addedAssets.push(created);
          if (check.warning) {
            onNotify?.(check.warning);
          }
        } catch (err) {
          errors.push(err instanceof Error ? err.message : `${file.name} 변환 오류`);
        }
      }

      if (!isMountedRef.current) return;
      if (projectGenRef.current !== reqProjectGen) return;
      if (addedAssets.length > 0) {
        const merged = [...latestAssetsRef.current, ...addedAssets];
        latestAssetsRef.current = merged;
        onChangeAssets(merged);
        onNotify?.(`에셋 ${addedAssets.length}개를 프로젝트에 추가했습니다 (data URI 인라인 저장).`);
      }
      if (errors.length > 0) {
        setUploadError(errors.join(' '));
      } else {
        setUploadError(null);
      }
    };

    const nextChain = uploadChainRef.current.then(run, run);
    uploadChainRef.current = nextChain;
    return nextChain;
  };

  const handleAddPreset = (preset: CodockAsset) => {
    setUploadError(null);
    const currentAssets = latestAssetsRef.current;
    if (currentAssets.some((a) => a.id === preset.id)) {
      onNotify?.(`'${preset.name}' 프리셋은 이미 추가되어 있습니다.`);
      return;
    }
    const nextAssets: CodockAsset[] = [...currentAssets, { ...preset, createdAt: Date.now() }];
    latestAssetsRef.current = nextAssets;
    onChangeAssets(nextAssets);
    onNotify?.(`내장 프리셋 '${preset.name}' 추가 완료!`);
  };

  const handleDeleteAsset = (id: string) => {
    if (playingId === id) stopAudio();
    const currentAssets = latestAssetsRef.current;
    const target = currentAssets.find((a) => a.id === id);
    const nextAssets = currentAssets.filter((a) => a.id !== id);
    latestAssetsRef.current = nextAssets;
    onChangeAssets(nextAssets);
    if (target) onNotify?.(`에셋 '${target.name}'을(를) 삭제했습니다.`);
  };

  const handleCopyId = async (id: string) => {
    const ref = `asset:${id}`;
    if (!navigator.clipboard?.writeText) {
      onNotify?.('클립보드 복사를 지원하지 않는 환경입니다.');
      return;
    }
    try {
      await navigator.clipboard.writeText(ref);
      if (!isMountedRef.current) return;
      setCopiedId(id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (!isMountedRef.current) return;
        setCopiedId((c) => (c === id ? null : c));
      }, 1400);
      onNotify?.(`에셋 참조 복사됨: ${ref}`);
    } catch {
      if (isMountedRef.current) {
        onNotify?.('에셋 참조 복사에 실패했습니다.');
      }
    }
  };

  const handleDragStart = (e: React.DragEvent, asset: CodockAsset) => {
    e.dataTransfer.setData(
      CODOCK_ASSET_DRAG_MIME,
      JSON.stringify({ id: asset.id, kind: asset.kind, name: asset.name })
    );
    e.dataTransfer.effectAllowed = 'copy';
  };

  const filteredAssets = filter === 'all' ? assets : assets.filter((a) => a.kind === filter);
  const filteredPresets = BUILTIN_CODOCK_ASSETS.filter((p) => p.kind === presetTab);

  return (
    <div
      className={`asset-studio-panel ${compact ? 'asset-studio-panel--compact' : ''}`}
      data-testid="codock-asset-panel"
    >
      {/* Upload Dropzone */}
      <div
        className={`asset-upload-zone ${dropActive ? 'active' : ''}`}
        data-testid="codock-asset-upload-zone"
        onDragOver={(e) => {
          e.preventDefault();
          setDropActive(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDropActive(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDropActive(false);
          if (e.dataTransfer.files?.length) {
            void handleFiles(e.dataTransfer.files);
          }
        }}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        aria-label="에셋 파일 업로드 (클릭 또는 드래그)"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
      >
        <input
          id="asset-studio-file-upload"
          name="assetFileUpload"
          ref={fileInputRef}
          type="file"
          multiple
          accept=".svg,.png,.wav,.mp3,image/svg+xml,image/png,audio/wav,audio/mpeg"
          style={{ display: 'none' }}
          data-testid="codock-asset-file-input"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />
        <Upload size={15} className="asset-upload-icon" />
        <div className="asset-upload-text">
          <strong>SVG / PNG · WAV / MP3 업로드</strong>
          <span>파일당 최대 512KB · 클릭 또는 드래그</span>
        </div>
      </div>

      {/* Capacity Bar & Limit Warning */}
      <div className="asset-usage-box" data-testid="codock-asset-usage">
        <div className="asset-usage-head">
          <span>에셋 용량 ({assets.length}개)</span>
          <span className={usage.exceedsRecommendedTotal ? 'asset-usage-warn-text' : ''}>
            {formatAssetBytes(usage.totalBytes)} / 권장 {formatAssetBytes(ASSET_RECOMMENDED_TOTAL_BYTES)}
          </span>
        </div>
        <div
          className="asset-usage-track"
          role="progressbar"
          aria-label="에셋 용량 사용률"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={usagePercent}
          aria-valuetext={`${formatAssetBytes(usage.totalBytes)} / 권장 ${formatAssetBytes(ASSET_RECOMMENDED_TOTAL_BYTES)} (${usagePercent}%)`}
        >
          <div
            className={`asset-usage-fill ${usage.exceedsRecommendedTotal ? 'warn' : ''}`}
            style={{ width: `${usagePercent}%` }}
          />
        </div>
        <div className="asset-usage-hint">
          개당 {formatAssetBytes(ASSET_MAX_FILE_BYTES)} 이하 · .web.BDM 내보내기 시 index.html에 data URI로 인라인됩니다.
        </div>
      </div>

      {uploadError && (
        <div className="asset-alert asset-alert--error" role="alert" data-testid="codock-asset-error">
          <AlertTriangle size={13} />
          <span>{uploadError}</span>
        </div>
      )}

      {usage.exceedsRecommendedTotal && (
        <div className="asset-alert asset-alert--warn" role="status" aria-live="polite" data-testid="codock-asset-size-warning">
          <AlertTriangle size={13} />
          <span>
            총 용량이 권장 한도({formatAssetBytes(ASSET_RECOMMENDED_TOTAL_BYTES)})를 초과했습니다.
          </span>
        </div>
      )}

      {/* Filter Pills */}
      <div className="asset-filter-row" role="group" aria-label="에셋 종류 필터">
        {(
          [
            { id: 'all', label: '전체' },
            { id: 'image', label: '이미지' },
            { id: 'audio', label: '효과음' },
            { id: 'background', label: '배경' },
          ] as Array<{ id: AssetFilter; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            className={`asset-filter-pill ${filter === item.id ? 'active' : ''}`}
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
        <button
          type="button"
          className={`asset-preset-toggle ${showPresets ? 'active' : ''}`}
          data-testid="codock-asset-presets-toggle"
          aria-expanded={showPresets}
          aria-controls="asset-studio-presets-panel"
          onClick={() => setShowPresets((v) => !v)}
          title="내장 교실 아이콘 · 합성 톤 · 칠판/모눈 배경 프리셋"
        >
          <Sparkles size={11} aria-hidden="true" /> 프리셋
        </button>
      </div>

      {/* Built-in Presets Section */}
      {showPresets && (
        <div id="asset-studio-presets-panel" className="asset-presets-box" data-testid="codock-asset-presets">
          <div
            className="asset-preset-tabs"
            role="tablist"
            aria-label="내장 프리셋 분류"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              const tabs: CodockAssetKind[] = ['image', 'audio', 'background'];
              const curIdx = tabs.indexOf(presetTab);
              let nextIdx = -1;
              if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % tabs.length;
              else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + tabs.length) % tabs.length;
              else if (e.key === 'Home') nextIdx = 0;
              else if (e.key === 'End') nextIdx = tabs.length - 1;
              if (nextIdx >= 0) {
                e.preventDefault();
                setPresetTab(tabs[nextIdx]);
                presetTabRefs.current[nextIdx]?.focus();
              }
            }}
          >
            {(
              [
                { id: 'image', label: '교실 아이콘', icon: <ImageIcon size={11} aria-hidden="true" /> },
                { id: 'audio', label: '합성 톤', icon: <Music size={11} aria-hidden="true" /> },
                { id: 'background', label: '칠판/모눈', icon: <Layers size={11} aria-hidden="true" /> },
              ] as Array<{ id: CodockAssetKind; label: string; icon: React.ReactNode }>
            ).map((tab, idx) => {
              const selected = presetTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    presetTabRefs.current[idx] = el;
                  }}
                  id={`asset-preset-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="asset-studio-preset-tabpanel"
                  tabIndex={selected ? 0 : -1}
                  className={`asset-preset-tab ${selected ? 'active' : ''}`}
                  onClick={() => setPresetTab(tab.id)}
                >
                  {tab.icon} {tab.label}
                </button>
              );
            })}
          </div>
          <div
            id="asset-studio-preset-tabpanel"
            role="tabpanel"
            aria-labelledby={`asset-preset-tab-${presetTab}`}
            className="asset-preset-grid"
          >
            {filteredPresets.map((preset) => {
              const added = assets.some((a) => a.id === preset.id);
              const isPlaying = playingId === preset.id;
              return (
                <div key={preset.id} className="asset-preset-item">
                  {preset.kind === 'audio' ? (
                    <button
                      type="button"
                      className={`asset-audio-thumb ${isPlaying ? 'playing' : ''}`}
                      onClick={() => togglePlayAudio(preset)}
                      title={isPlaying ? '정지' : '효과음 미리듣기'}
                      aria-pressed={isPlaying}
                      aria-label={isPlaying ? `${preset.name} 정지` : `${preset.name} 효과음 미리듣기`}
                    >
                      {isPlaying ? <Square size={12} /> : <Play size={12} />}
                    </button>
                  ) : (
                    <img
                      src={preset.dataUri}
                      alt={preset.name}
                      className="asset-preset-thumb"
                      draggable
                      onDragStart={(e) => handleDragStart(e, preset)}
                    />
                  )}
                  <div className="asset-preset-meta">
                    <span className="asset-preset-name" title={preset.name}>
                      {preset.name.replace(/\.(svg|wav)$/i, '')}
                    </span>
                    <span className="asset-preset-size">{formatAssetBytes(preset.sizeBytes)}</span>
                  </div>
                  <button
                    type="button"
                    className={`asset-mini-btn ${added ? 'added' : ''}`}
                    onClick={() => handleAddPreset(preset)}
                    disabled={added}
                    title={added ? '프로젝트에 추가됨' : '프로젝트에 추가'}
                    aria-label={added ? `${preset.name} 프로젝트에 추가됨` : `${preset.name} 프로젝트에 추가`}
                  >
                    {added ? <Check size={11} /> : <Plus size={11} />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Project Assets List */}
      <div className="asset-list">
        {filteredAssets.length === 0 ? (
          <div className="asset-empty">
            {assets.length === 0
              ? '아직 프로젝트 에셋이 없습니다. 위에서 파일을 올리거나 내장 프리셋을 추가해 보세요.'
              : '선택한 필터에 해당하는 에셋이 없습니다.'}
          </div>
        ) : (
          filteredAssets.map((asset) => {
            const isPlaying = playingId === asset.id;
            const isVisual = asset.kind === 'image' || asset.kind === 'background';
            return (
              <div
                key={asset.id}
                className="asset-card"
                data-testid={`codock-asset-card-${asset.id}`}
                draggable={isVisual}
                onDragStart={(e) => {
                  if (isVisual) handleDragStart(e, asset);
                }}
                title={isVisual ? (onApplyAsset ? '썸네일을 클릭하거나 캔버스 이미지/버튼으로 드래그하여 적용' : '캔버스 이미지/버튼으로 드래그하여 적용') : '미리듣기 버튼으로 효과음 재생'}
              >
                <div className="asset-card-top">
                  {isVisual ? (
                    isSafeAssetDataUri(asset.dataUri) ? (
                      <img
                        src={asset.dataUri}
                        alt={asset.name}
                        className="asset-card-thumb"
                        onClick={() => onApplyAsset?.(asset, asset.kind === 'background' ? 'page-bg' : 'image')}
                      />
                    ) : (
                      <div
                        className="asset-card-thumb"
                        aria-label={`${asset.name} (안전하지 않은 이미지 URI 차단됨)`}
                        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94A3B8' }}
                      >
                        <ImageIcon size={16} aria-hidden="true" />
                      </div>
                    )
                  ) : (
                    <button
                      type="button"
                      className={`asset-audio-thumb asset-audio-thumb--lg ${isPlaying ? 'playing' : ''}`}
                      data-testid={`codock-asset-play-${asset.id}`}
                      onClick={() => togglePlayAudio(asset)}
                      title={isPlaying ? '정지' : '효과음 미리듣기'}
                      aria-pressed={isPlaying}
                      aria-label={isPlaying ? `${asset.name} 정지` : `${asset.name} 효과음 미리듣기`}
                    >
                      {isPlaying ? <Square size={14} /> : <Play size={14} />}
                    </button>
                  )}
                  <div className="asset-card-info">
                    <div className="asset-card-name" title={asset.name}>
                      {asset.name}
                    </div>
                    <div className="asset-card-sub">
                      <span>{asset.kind === 'audio' ? '효과음' : asset.kind === 'background' ? '배경' : '이미지'}</span>
                      <span>·</span>
                      <span>{formatAssetBytes(asset.sizeBytes)}</span>
                    </div>
                  </div>
                  <div className="asset-card-icons">
                    <button
                      type="button"
                      className="fb-icon-btn"
                      onClick={() => void handleCopyId(asset.id)}
                      title="asset:ID 참조 복사"
                      aria-label={`${asset.name} 참조 ID 복사`}
                    >
                      {copiedId === asset.id ? <Check size={11} /> : <Copy size={11} />}
                    </button>
                    <button
                      type="button"
                      className="fb-icon-btn danger"
                      onClick={() => handleDeleteAsset(asset.id)}
                      title="에셋 삭제"
                      aria-label={`${asset.name} 에셋 삭제`}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>

                {isVisual && onApplyAsset && (
                  <div className="asset-card-actions">
                    <button
                      type="button"
                      className="asset-apply-btn"
                      onClick={() => onApplyAsset(asset, 'image')}
                      title="선택한 Image 컴포넌트에 적용 (미선택 시 새 이미지 추가)"
                    >
                      Image 적용
                    </button>
                    <button
                      type="button"
                      className="asset-apply-btn"
                      onClick={() => onApplyAsset(asset, 'button-bg')}
                      title="선택한 버튼(또는 카드) 배경 이미지로 적용"
                    >
                      버튼 배경
                    </button>
                    <button
                      type="button"
                      className="asset-apply-btn"
                      onClick={() => onApplyAsset(asset, 'page-bg')}
                      title="페이지 배경 이미지로 적용"
                    >
                      페이지 배경
                    </button>
                  </div>
                )}

                {asset.kind === 'audio' && (
                  <div className="asset-card-actions">
                    <button
                      type="button"
                      className={`asset-apply-btn ${isPlaying ? 'active' : ''}`}
                      onClick={() => togglePlayAudio(asset)}
                    >
                      {isPlaying ? (
                        <>
                          <Square size={10} /> 정지
                        </>
                      ) : (
                        <>
                          <Play size={10} /> 미리듣기
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="asset-apply-btn"
                      onClick={() => void handleCopyId(asset.id)}
                    >
                      {copiedId === asset.id ? '복사됨' : '참조 복사'}
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
