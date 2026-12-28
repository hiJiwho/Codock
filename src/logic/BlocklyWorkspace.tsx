import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import { javascriptGenerator } from 'blockly/javascript';
import {
  CODOCK_BLOCKLY_THEME,
  CODOCK_ENTRY_PALETTE,
  getCodockToolbox,
  registerCodockBlocks,
  resolveInitialBlocksXml,
  setCodockCompIdOptions,
  syncDynamicSdkExtensions,
  buildToolboxCompIdSignature,
} from './codockBlocks';
import {
  fetchCodockSdkExtensionFromUrl,
  MAX_EXTENSIONS_PER_PROJECT,
  MAX_TOTAL_DYNAMIC_BLOCKS,
  normalizeGitHubSdkUrl,
} from '../../sdk/codock-sdk-extension';
import { useModalA11y } from '../utils/useModalA11y';
import { useBackdropDismiss } from '../utils/useBackdropDismiss';
import {
  createClickAutoConnectController,
  type BlocklyEventLike,
} from './blocklyAutoConnect';
import { filterExtensionsForStudio, type StudioMode } from '../../sdk/studio-mode';
import { applyStudioDevicePermissionBadges } from '../services/device/studio-device-wiring.mjs';
import type { InstalledCodockSdkExtension, ProjectKind } from '../types/project';
import type { UiComponentEntry } from '../utils/uiTreeUtils';
import '../styles/blockly-entry.css';

interface BlocklyWorkspaceProps {
  projectKind: ProjectKind;
  blocksXml: string;
  compIds?: UiComponentEntry[];
  projectSessionId?: number;
  activeSessionIdRef?: React.MutableRefObject<number>;
  onSyncFromBlocks: (xml: string, generatedTs: string) => void;
  tsDivergedFromBlocks?: boolean;
  sdkExtensions?: InstalledCodockSdkExtension[];
  /** Round 79 — active studio mode. Exclusive blocks of the other studio are filtered out. */
  studioMode?: StudioMode;
  /** Round 82 (Track 25) — opt-in device permission badge labels keyed by SDK extension name. */
  devicePermissionBadges?: Record<string, string> | null;
  onAddSdkExtension?: (ext: InstalledCodockSdkExtension) => void;
  onRemoveSdkExtension?: (extId: string) => void;
}

export const BLOCKLY_LOCAL_MEDIA_PATH = './blockly/media/';

export const MAX_BLOCKS_XML_BYTES = 2 * 1024 * 1024;

export const BlocklyWorkspace: React.FC<BlocklyWorkspaceProps> = React.memo(({
  projectKind,
  blocksXml,
  compIds = [],
  projectSessionId,
  activeSessionIdRef,
  onSyncFromBlocks,
  tsDivergedFromBlocks = false,
  sdkExtensions: installedSdkExtensions = [],
  studioMode,
  devicePermissionBadges = null,
  onAddSdkExtension,
  onRemoveSdkExtension,
}) => {
  // Round 79 — studio mode filtering: Web-only blocks are hidden in Flutter studio (and vice versa).
  // The filtered list keeps the local name `sdkExtensions` so the toolbox/sync effects below stay shared
  // with the R70/R71 narrow-signature gating; management UI uses `installedSdkExtensions` (unfiltered).
  const sdkExtensions = useMemo(
    () => filterExtensionsForStudio<InstalledCodockSdkExtension>(installedSdkExtensions, studioMode),
    [installedSdkExtensions, studioMode],
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);
  const autoConnectRef = useRef<ReturnType<typeof createClickAutoConnectController> | null>(null);
  const lastEmittedXmlRef = useRef<string | null>(null);
  const isApplyingExternalXmlRef = useRef<boolean>(false);
  const pendingSyncRef = useRef<boolean>(false);
  const [deferredSyncTick, setDeferredSyncTick] = useState(0);
  const hasDeferredExternalXmlRef = useRef<boolean>(false);
  const copyTimerRef = useRef<number | null>(null);
  const onSyncRef = useRef(onSyncFromBlocks);
  onSyncRef.current = onSyncFromBlocks;

  const [isWorkspaceEmpty, setIsWorkspaceEmpty] = useState(true);
  const [copiedCompId, setCopiedCompId] = useState<string | null>(null);
  const [xmlRecoveryNotice, setXmlRecoveryNotice] = useState<string | null>(null);
  const [failedRawXml, setFailedRawXml] = useState<string | null>(null);
  const [rawXmlCopied, setRawXmlCopied] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [extModalOpen, setExtModalOpen] = useState(false);
  const [extUrlInput, setExtUrlInput] = useState('');
  const [extLoading, setExtLoading] = useState(false);
  const [extError, setExtError] = useState<string | null>(null);
  const extModalRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(
    extModalRef,
    () => {
      if (!extLoading) setExtModalOpen(false);
    },
    extModalOpen,
  );
  const extModalBackdropProps = useBackdropDismiss(
    () => {
      if (!extLoading) setExtModalOpen(false);
    },
    extModalOpen && !extLoading,
  );

  const normalizedExtPreview = extUrlInput.trim() ? normalizeGitHubSdkUrl(extUrlInput) : null;

  const handleImportSdkExtension = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddSdkExtension || extLoading) return;
    if (installedSdkExtensions.length >= MAX_EXTENSIONS_PER_PROJECT) {
      setExtError(`프로젝트당 최대 ${MAX_EXTENSIONS_PER_PROJECT}개의 확장(SDK)만 추가할 수 있습니다.`);
      return;
    }
    setExtError(null);
    setExtLoading(true);
    try {
      const res = await fetchCodockSdkExtensionFromUrl(extUrlInput);
      if (!isMountedRef.current) return;
      if (!res.ok) {
        setExtError(res.error);
        return;
      }
      const existingUrl = installedSdkExtensions.some(
        (item) =>
          item.manifest.id !== res.extension.manifest.id &&
          item.sourceUrl.toLowerCase() === res.extension.sourceUrl.toLowerCase(),
      );
      if (existingUrl) {
        setExtError('이미 동일한 GitHub URL의 확장(SDK)이 추가되어 있습니다.');
        return;
      }
      const currentBlocks = installedSdkExtensions
        .filter((item) => item.manifest.id !== res.extension.manifest.id)
        .reduce((sum, item) => sum + item.manifest.blocks.length, 0);
      if (currentBlocks + res.extension.manifest.blocks.length > MAX_TOTAL_DYNAMIC_BLOCKS) {
        setExtError(`전체 동적 SDK 블록 수는 최대 ${MAX_TOTAL_DYNAMIC_BLOCKS}개까지 허용됩니다.`);
        return;
      }
      onAddSdkExtension(res.extension);
      setExtUrlInput('');
      setExtModalOpen(false);
    } finally {
      if (isMountedRef.current) setExtLoading(false);
    }
  };

  const compIdSignature = compIds.map((c) => `${c.compId}:${c.type || ''}`).join('|');
  // CDK-R71-02: `compIdSignature` tracks every component, but the toolbox flyout only renders the
  // preferred compId per COMP_ID block type. Gate `ws.updateToolbox` on this narrower signature
  // (+ projectKind / sdkExtensions) so adding an unrelated component never rebuilds the toolbox
  // and closes an open flyout or cancels an in-progress drag.
  const toolboxCompIdSignature = buildToolboxCompIdSignature(compIds);
  const toolboxProjectKeyRef = useRef<string>('');
  const toolboxCompIdKeyRef = useRef<string>('');
  const buildToolboxProjectKey = () =>
    `${projectKind}::${studioMode ?? 'all'}::${sdkExtensions
      .map((ext) => `${ext?.manifest?.id ?? ''}@${ext?.sourceUrl ?? ''}#${ext?.manifest?.blocks?.length ?? 0}`)
      .join('|')}`;

  useEffect(() => {
    setCodockCompIdOptions(compIds);
  }, [compIds]);

  useEffect(() => {
    // CDK-R80-01: studio filtering only hides blocks from the toolbox (`sdkExtensions`). Block
    // definitions (and their JS generators) must stay registered for every *installed* extension —
    // otherwise a block that is already on the workspace loses its generator and
    // `javascriptGenerator.workspaceToCode` throws on the next edit, freezing blocks → TS sync for
    // the whole workspace. Legacy callers without a studio mode keep the exact previous call.
    if (studioMode === undefined) {
      syncDynamicSdkExtensions(sdkExtensions);
    } else {
      syncDynamicSdkExtensions(installedSdkExtensions);
    }
    const ws = workspaceRef.current;
    if (!ws) {
      // The workspace is injected by the effect below; record the keys it is built with.
      toolboxProjectKeyRef.current = buildToolboxProjectKey();
      toolboxCompIdKeyRef.current = toolboxCompIdSignature;
      return;
    }
    const nextProjectKey = buildToolboxProjectKey();
    if (
      toolboxProjectKeyRef.current === nextProjectKey &&
      toolboxCompIdKeyRef.current === toolboxCompIdSignature
    ) {
      // CDK-R71-02: nothing the flyout renders changed → keep the current toolbox (and flyout).
      return;
    }
    toolboxProjectKeyRef.current = nextProjectKey;
    toolboxCompIdKeyRef.current = toolboxCompIdSignature;
    // CDK-R70-06: the flyout blocks' default COMP_ID comes from the project's real compIds.
    // CDK-R80-03: built-in categories follow the active studio mode too (Web-only Node/Network
    // built-ins are hidden in Flutter studio). Legacy callers without a studioMode keep the
    // original 2-argument call unchanged.
    if (studioMode === undefined) {
      ws.updateToolbox(getCodockToolbox(projectKind, sdkExtensions));
    } else {
      ws.updateToolbox(getCodockToolbox(projectKind, sdkExtensions, studioMode));
    }
  }, [projectKind, sdkExtensions, compIdSignature]);

  // Round 82 (Track 25): opt-in device permission badges. With no injected bridge the prop stays
  // null, so this effect returns early and the R80/R81 toolbox calls above remain the only writers.
  const devicePermissionBadgeKey = devicePermissionBadges ? JSON.stringify(devicePermissionBadges) : '';
  useEffect(() => {
    if (!devicePermissionBadges || !devicePermissionBadgeKey || devicePermissionBadgeKey === '{}') return;
    const ws = workspaceRef.current;
    if (!ws) return;
    const baseToolbox = studioMode === undefined
      ? getCodockToolbox(projectKind, sdkExtensions)
      : getCodockToolbox(projectKind, sdkExtensions, studioMode);
    ws.updateToolbox(applyStudioDevicePermissionBadges(baseToolbox, devicePermissionBadges));
  }, [devicePermissionBadgeKey, projectKind, sdkExtensions, studioMode]);

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    registerCodockBlocks();
    if (!containerRef.current) return;

    const ws = Blockly.inject(containerRef.current, {
      renderer: 'zelos',
      media: BLOCKLY_LOCAL_MEDIA_PATH,
      toolbox: getCodockToolbox(projectKind, sdkExtensions),
      theme: CODOCK_BLOCKLY_THEME,
      grid: { spacing: 24, length: 2, colour: '#CBD5E1', snap: true },
      zoom: {
        controls: true,
        wheel: true,
        startScale: 0.9,
        maxScale: 2,
        minScale: 0.45,
        scaleSpeed: 1.15,
      },
      move: {
        scrollbars: { horizontal: true, vertical: true },
        drag: true,
        wheel: true,
      },
      trashcan: true,
      sounds: false,
    });

    let disposed = false;
    workspaceRef.current = ws;
    // CDK-R80-03: the injected toolbox is the default (Web) one; in Flutter studio apply the
    // studio-filtered built-in categories immediately. Later studio switches are handled by the
    // updateToolbox effect above (its `sdkExtensions` identity changes with `studioMode`).
    if (studioMode !== undefined) {
      ws.updateToolbox(getCodockToolbox(projectKind, sdkExtensions, studioMode));
    }

    const updateHistoryState = () => {
      if (disposed || workspaceRef.current !== ws) return;
      setCanUndo(ws.getUndoStack().length > 0);
      setCanRedo(ws.getRedoStack().length > 0);
    };

    const updateEmptyState = () => {
      if (disposed || workspaceRef.current !== ws) return;
      const realBlockCount = ws
        .getAllBlocks(false)
        .filter((b) => !b.isShadow() && !b.isInsertionMarker()).length;
      setIsWorkspaceEmpty(realBlockCount === 0);
    };

    const autoConnect = createClickAutoConnectController(ws, {
      getSelectedBlock: () => {
        const selected = Blockly.common.getSelected();
        if (selected && selected instanceof Blockly.BlockSvg) {
          return selected;
        }
        return null;
      },
      runInEventGroup: (group, fn) => {
        const prevGroup = Blockly.Events.getGroup();
        Blockly.Events.setGroup(group);
        try {
          fn();
        } finally {
          Blockly.Events.setGroup(prevGroup);
        }
      },
    });
    autoConnectRef.current = autoConnect;

    const initialXml = resolveInitialBlocksXml(blocksXml);
    lastEmittedXmlRef.current = blocksXml;
    if (initialXml) {
      isApplyingExternalXmlRef.current = true;
      autoConnect.setLoading(true);
      Blockly.Events.disable();
      try {
        const xmlBytes =
          typeof TextEncoder !== 'undefined'
            ? new TextEncoder().encode(initialXml)
            : initialXml;
        if (xmlBytes.length > MAX_BLOCKS_XML_BYTES) {
          throw new Error('Blocks XML exceeds safety size limit');
        }
        const dom = Blockly.utils.xml.textToDom(initialXml);
        Blockly.Xml.domToWorkspace(dom, ws);
        ws.clearUndo();
        lastEmittedXmlRef.current = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
        setXmlRecoveryNotice(null);
        setFailedRawXml(null);
      } catch (err) {
        const isSizeError = err instanceof Error && /size limit/i.test(err.message);
        setFailedRawXml(blocksXml || initialXml);
        setRawXmlCopied(false);
        const limitMb = Math.round(MAX_BLOCKS_XML_BYTES / (1024 * 1024));
        setXmlRecoveryNotice(
          isSizeError
            ? `블록 XML 크기가 안전 한도(${limitMb} MB)를 초과해 기본 블록 워크스페이스로 복구했습니다.`
            : '손상된 블록 XML을 감지해 기본 블록 워크스페이스로 복구했습니다.'
        );
        try {
          ws.clear();
          const fallbackDom = Blockly.utils.xml.textToDom(resolveInitialBlocksXml(''));
          Blockly.Xml.domToWorkspace(fallbackDom, ws);
          ws.clearUndo();
          lastEmittedXmlRef.current = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
        } catch {
          // leave clean empty workspace
        }
      } finally {
        Blockly.Events.enable();
        autoConnect.setLoading(false);
        isApplyingExternalXmlRef.current = false;
      }
    }

    updateEmptyState();
    updateHistoryState();

    const buildWorkspaceSyncPayload = (): { xmlText: string; ts: string } | null => {
      try {
        const xmlDom = Blockly.Xml.workspaceToDom(ws);
        const xmlText = Blockly.Xml.domToText(xmlDom);
        const code = javascriptGenerator.workspaceToCode(ws);
        if (code.trim()) {
          const hasTopLevelAwait = /(?:^|\n)\s*(?:const\s+|let\s+|var\s+)?await\b/.test(code);
          const wrappedCode = hasTopLevelAwait
            ? `(async (): Promise<void> => {\n${code}})();\n`
            : code;
          return { xmlText, ts: `// Auto-generated from Codock Blocks (TypeScript)\n${wrappedCode}` };
        }
        return { xmlText, ts: '' };
      } catch {
        return null;
      }
    };

    let queuedSyncPayload: { xmlText: string; ts: string } | null = null;
    let syncMicrotaskScheduled = false;

    const emitSync = (xmlText: string, ts: string) => {
      lastEmittedXmlRef.current = xmlText;
      pendingSyncRef.current = true;
      queuedSyncPayload = { xmlText, ts };
      if (syncMicrotaskScheduled) return;
      syncMicrotaskScheduled = true;
      queueMicrotask(() => {
        syncMicrotaskScheduled = false;
        const nextPayload = queuedSyncPayload;
        queuedSyncPayload = null;
        pendingSyncRef.current = false;
        if (hasDeferredExternalXmlRef.current && !disposed && workspaceRef.current === ws) {
          hasDeferredExternalXmlRef.current = false;
          setDeferredSyncTick((t) => t + 1);
          return;
        }
        if (nextPayload && !disposed && workspaceRef.current === ws && !isStaleSession()) {
          try {
            onSyncRef.current(nextPayload.xmlText, nextPayload.ts);
          } catch {
            // isolate sync callback errors inside microtask
          }
        }
      });
    };

    const isStaleSession = (): boolean =>
      Boolean(
        activeSessionIdRef &&
          typeof projectSessionId === 'number' &&
          activeSessionIdRef.current !== projectSessionId
      );

    const flushWorkspaceSyncNow = () => {
      if (disposed || isApplyingExternalXmlRef.current || workspaceRef.current !== ws || isStaleSession()) return;
      try {
        Blockly.WidgetDiv?.hide?.();
      } catch {
        // ignore widget close errors during unmount
      }
      try {
        Blockly.DropDownDiv?.hideWithoutAnimation?.();
      } catch {
        // ignore dropdown close errors during unmount
      }
      const payload = buildWorkspaceSyncPayload();
      if (!payload) return;
      if (payload.xmlText !== lastEmittedXmlRef.current || pendingSyncRef.current) {
        queuedSyncPayload = null;
        lastEmittedXmlRef.current = payload.xmlText;
        pendingSyncRef.current = false;
        onSyncRef.current(payload.xmlText, payload.ts);
      }
    };

    const listener = (ev: Blockly.Events.Abstract) => {
      if (disposed || isApplyingExternalXmlRef.current || workspaceRef.current !== ws) return;
      updateHistoryState();
      try {
        autoConnect.handleEvent(ev as unknown as BlocklyEventLike);
      } catch {
        // Guard against stale Blockly connections during rapid edits
      }
      updateHistoryState();
      queueMicrotask(updateHistoryState);
      if (ev.type === Blockly.Events.BLOCK_CREATE || ev.type === Blockly.Events.BLOCK_DELETE || ev.type === Blockly.Events.FINISHED_LOADING) updateEmptyState();
      if (ev.isUiEvent || ev.type === Blockly.Events.BLOCK_FIELD_INTERMEDIATE_CHANGE) return;
      updateEmptyState();
      try {
        const xmlText = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
        const code = javascriptGenerator.workspaceToCode(ws);
        if (code.trim()) {
          const wrappedCode = /(?:^|\n)\s*(?:const\s+|let\s+|var\s+)?await\b/.test(code) ? `(async (): Promise<void> => {\n${code}})();\n` : code;
          emitSync(xmlText, `// Auto-generated from Codock Blocks (TypeScript)\n${wrappedCode}`);
        } else {
          if (ev.type === Blockly.Events.BLOCK_CREATE || ev.type === Blockly.Events.BLOCK_DELETE || ev.type === Blockly.Events.BLOCK_MOVE || ev.type === Blockly.Events.BLOCK_CHANGE) {
            lastEmittedXmlRef.current = xmlText;
            pendingSyncRef.current = true;
            queuedSyncPayload = { xmlText, ts: '' };
            if (!syncMicrotaskScheduled) {
              syncMicrotaskScheduled = true;
              queueMicrotask(() => {
                syncMicrotaskScheduled = false;
                const p = queuedSyncPayload; queuedSyncPayload = null; pendingSyncRef.current = false;
                if (hasDeferredExternalXmlRef.current && !disposed && workspaceRef.current === ws) {
                  hasDeferredExternalXmlRef.current = false; setDeferredSyncTick((t) => t + 1); return;
                }
                if (p && !disposed && workspaceRef.current === ws && !isStaleSession()) {
                  try { onSyncRef.current(p.xmlText, p.ts); } catch { setXmlRecoveryNotice('블록 동기화 중 일시적인 오류가 발생했습니다. 마지막 정상 상태를 유지합니다.'); }
                }
              });
            }
          }
        }
      } catch {
        setXmlRecoveryNotice('블록 코드 변환 중 일시적인 오류가 발생했습니다. 마지막 정상 상태를 유지합니다.');
      }
    };

    const containerEl = containerRef.current;
    let compositionSyncRaf: number | null = null;
    const onContainerKeyDownCapture = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) {
        e.stopPropagation();
      }
    };
    const onContainerCompositionEnd = () => {
      if (disposed || workspaceRef.current !== ws) return;
      if (compositionSyncRaf !== null) {
        window.cancelAnimationFrame(compositionSyncRaf);
      }
      compositionSyncRaf = window.requestAnimationFrame(() => {
        compositionSyncRaf = null;
        if (disposed || workspaceRef.current !== ws || isApplyingExternalXmlRef.current) return;
        const payload = buildWorkspaceSyncPayload();
        if (payload && payload.xmlText !== lastEmittedXmlRef.current) {
          emitSync(payload.xmlText, payload.ts);
        }
      });
    };
    containerEl.addEventListener('keydown', onContainerKeyDownCapture, true);
    containerEl.addEventListener('compositionend', onContainerCompositionEnd, true);

    const toolboxResizeListener = (ev: Blockly.Events.Abstract) => {
      if (disposed || workspaceRef.current !== ws) return;
      if (ev.type === Blockly.Events.TOOLBOX_ITEM_SELECT) {
        window.requestAnimationFrame(() => {
          if (!disposed && workspaceRef.current === ws) {
            Blockly.svgResize(ws);
          }
        });
      }
    };
    ws.addChangeListener(listener);
    ws.addChangeListener(toolboxResizeListener);
    let resizeRaf: number | null = null;
    const resizeObs = new ResizeObserver(() => {
      if (disposed || workspaceRef.current !== ws || resizeRaf !== null) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = null;
        if (!disposed && workspaceRef.current === ws) {
          Blockly.svgResize(ws);
        }
      });
    });
    resizeObs.observe(containerEl);

    return () => {
      if (resizeRaf !== null) {
        window.cancelAnimationFrame(resizeRaf);
        resizeRaf = null;
      }
      if (compositionSyncRaf !== null) {
        window.cancelAnimationFrame(compositionSyncRaf);
        compositionSyncRaf = null;
      }
      flushWorkspaceSyncNow();
      disposed = true;
      queuedSyncPayload = null;
      pendingSyncRef.current = false;
      containerEl.removeEventListener('keydown', onContainerKeyDownCapture, true);
      containerEl.removeEventListener('compositionend', onContainerCompositionEnd, true);
      resizeObs.disconnect();
      ws.removeChangeListener(listener);
      ws.removeChangeListener(toolboxResizeListener);
      ws.dispose();
      workspaceRef.current = null;
      autoConnectRef.current = null;
    };
  }, [projectKind]);

  // Synchronize workspace if blocksXml changes externally (e.g., template/project/Drive/MCP switch)
  useEffect(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    if (pendingSyncRef.current) {
      hasDeferredExternalXmlRef.current = true;
      return;
    }
    if (blocksXml === lastEmittedXmlRef.current) return;

    lastEmittedXmlRef.current = blocksXml;
    const nextXml = resolveInitialBlocksXml(blocksXml);
    const autoConnect = autoConnectRef.current;
    isApplyingExternalXmlRef.current = true;
    autoConnect?.setLoading(true);
    Blockly.Events.disable();
    try {
      ws.clear();
      if (nextXml) {
        const nextXmlBytes =
          typeof TextEncoder !== 'undefined'
            ? new TextEncoder().encode(nextXml)
            : nextXml;
        if (nextXmlBytes.length > MAX_BLOCKS_XML_BYTES) {
          throw new Error('Blocks XML exceeds safety size limit');
        }
        const dom = Blockly.utils.xml.textToDom(nextXml);
        Blockly.Xml.domToWorkspace(dom, ws);
      }
      ws.clearUndo();
      lastEmittedXmlRef.current = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
      setXmlRecoveryNotice(null);
      setFailedRawXml(null);
    } catch (err) {
      const isSizeError = err instanceof Error && /size limit/i.test(err.message);
      const limitMb = Math.round(MAX_BLOCKS_XML_BYTES / (1024 * 1024));
      setFailedRawXml(blocksXml || nextXml);
      setRawXmlCopied(false);
      setXmlRecoveryNotice(
        isSizeError
          ? `블록 XML 크기가 안전 한도(${limitMb} MB)를 초과해 기본 블록 워크스페이스로 복구했습니다.`
          : '손상된 블록 XML을 감지해 기본 블록 워크스페이스로 복구했습니다.'
      );
      try {
        ws.clear();
        const fallbackDom = Blockly.utils.xml.textToDom(resolveInitialBlocksXml(''));
        Blockly.Xml.domToWorkspace(fallbackDom, ws);
        ws.clearUndo();
        lastEmittedXmlRef.current = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
      } catch {
        // leave clean empty workspace
      }
    } finally {
      Blockly.Events.enable();
      autoConnect?.setLoading(false);
      isApplyingExternalXmlRef.current = false;
    }
    const realBlockCount = ws
      .getAllBlocks(false)
      .filter((b) => !b.isShadow() && !b.isInsertionMarker()).length;
    setIsWorkspaceEmpty(realBlockCount === 0);
    setCanUndo(ws.getUndoStack().length > 0);
    setCanRedo(ws.getRedoStack().length > 0);
  }, [blocksXml, deferredSyncTick]);

  const isBodock = projectKind === 'bodock-web' || projectKind === 'bodock-flutter';

  const handleUndo = () => {
    const ws = workspaceRef.current;
    if (!ws) return;
    if (Blockly.WidgetDiv?.isVisible?.()) {
      Blockly.WidgetDiv.hide();
      return;
    }
    (Blockly.Events as unknown as { fireNow?: () => void }).fireNow?.();
    if (ws.getUndoStack().length === 0) return;
    ws.undo(false);
    setCanUndo(ws.getUndoStack().length > 0);
    setCanRedo(ws.getRedoStack().length > 0);
  };

  const handleRedo = () => {
    const ws = workspaceRef.current;
    if (!ws) return;
    if (Blockly.WidgetDiv?.isVisible?.()) {
      Blockly.WidgetDiv.hide();
      return;
    }
    (Blockly.Events as unknown as { fireNow?: () => void }).fireNow?.();
    if (ws.getRedoStack().length === 0) return;
    ws.undo(true);
    setCanUndo(ws.getUndoStack().length > 0);
    setCanRedo(ws.getRedoStack().length > 0);
  };

  const handleCopyCompId = async (compId: string) => {
    if (!compId || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(compId);
    } catch {
      return;
    }
    if (!isMountedRef.current) return;
    setCopiedCompId(compId);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedCompId((prev) => (prev === compId ? null : prev));
      copyTimerRef.current = null;
    }, 1200);
  };

  return (
    <div className="codock-blockly-shell">
      {xmlRecoveryNotice && (
        <div
          role="status"
          aria-live="polite"
          data-testid="codock-blockly-recovery-notice"
          style={{
            background: '#FFFBEB',
            borderBottom: '1px solid #FDE68A',
            color: '#92400E',
            padding: '6px 12px',
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span>{xmlRecoveryNotice}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {failedRawXml && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="codock-blockly-copy-raw-xml-btn"
                onClick={async () => {
                  let copied = false;
                  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                    try {
                      await navigator.clipboard.writeText(failedRawXml);
                      copied = true;
                    } catch {
                      // fallback below
                    }
                  }
                  if (!copied && typeof document !== 'undefined') {
                    const ta = document.createElement('textarea');
                    ta.value = failedRawXml;
                    ta.setAttribute('readonly', '');
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    document.body.appendChild(ta);
                    ta.select();
                    try {
                      copied = document.execCommand('copy');
                    } catch {
                      copied = false;
                    } finally {
                      document.body.removeChild(ta);
                    }
                  }
                  if (copied && isMountedRef.current) {
                    setRawXmlCopied(true);
                  }
                }}
              >
                {rawXmlCopied ? '원본 XML 복사됨' : '원본 XML 복사'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setXmlRecoveryNotice(null);
                setFailedRawXml(null);
              }}
            >
              닫기
            </button>
          </div>
        </div>
      )}
      <div className="codock-blockly-header">
        <div className="codock-blockly-mode">
          <span
            className={`codock-blockly-mode-badge ${
              isBodock
                ? 'codock-blockly-mode-badge--bodock'
                : 'codock-blockly-mode-badge--electron'
            }`}
          >
            {isBodock ? 'Bo-dock SDK v2.0' : 'Electron · Node.js'}
          </span>
          <span className="codock-blockly-mode-desc">
            {isBodock
              ? 'Bo-dock 모듈 모드 — 학교 · 급식 · 시간표 · 테마 · 위젯 블록 활성화됨'
              : '노트북 앱 모드 — Node.js 파일/셸 API & NPM 모듈 추가 블록 활성화됨'}
          </span>
        </div>
        <div className="codock-blockly-header-right">
          <div className="codock-blockly-history" role="group" aria-label="블록 작업 이력">
            <button
              type="button"
              data-testid="codock-blockly-undo-btn"
              className="codock-blockly-history-btn"
              onClick={handleUndo}
              disabled={!canUndo}
              aria-label="실행 취소"
              title="실행 취소 (Ctrl+Z)"
            >
              ↶
            </button>
            <button
              type="button"
              data-testid="codock-blockly-redo-btn"
              className="codock-blockly-history-btn"
              onClick={handleRedo}
              disabled={!canRedo}
              aria-label="다시 실행"
              title="다시 실행 (Ctrl+Shift+Z / Ctrl+Y)"
            >
              ↷
            </button>
          </div>
        {compIds.length > 0 && (
          <div className="codock-blockly-comp-list">
            <span className="codock-blockly-comp-label">UI ID (클릭 복사):</span>
            {compIds.slice(0, 8).map((c) => {
              const isCopied = copiedCompId === c.compId;
              return (
                <button
                  key={c.compId}
                  type="button"
                  className={`codock-blockly-comp-chip ${
                    isCopied ? 'codock-blockly-comp-chip--copied' : ''
                  }`}
                  onClick={() => handleCopyCompId(c.compId)}
                  title={`${c.type} — ${c.label}`}
                >
                  {isCopied ? `${c.compId} ✓` : c.compId}
                </button>
              );
            })}
          </div>
        )}
        </div>
      </div>

      <div role="note" className="codock-blockly-hint">
        <span className="codock-blockly-hint-dot" aria-hidden="true" />
        <span>
          블록을 클릭해 추가하면 선택한 블록의 빈 칸에 자동으로 연결됩니다 (연결할 곳이 없으면 빈 영역에 배치됩니다)
        </span>
      </div>

      {tsDivergedFromBlocks && (
        <div
          role="status"
          className="codock-blockly-hint"
          style={{ background: '#FEF3C7', color: '#92400E', borderBottom: '1px solid #FDE68A' }}
          data-testid="codock-blocks-ts-diverged-banner"
        >
          <span>
            TS 코드 탭에서 직접 수정된 내용이 있습니다. 블록을 편집하면 블록 기준으로 TS 코드가 다시 생성됩니다.
          </span>
        </div>
      )}
      <div className="codock-blockly-stage">
        <div
          ref={containerRef}
          className="codock-blockly-canvas"
          role="application"
          aria-label="블록 코딩 작업 영역"
        />
        {isWorkspaceEmpty && (
          <div className="codock-blockly-empty" aria-hidden="true">
            <div className="codock-blockly-empty-card">
              <div className="codock-blockly-empty-blocks">
                <span className="codock-blockly-empty-pill codock-blockly-empty-pill--event" />
                <span className="codock-blockly-empty-pill codock-blockly-empty-pill--ui" />
                <span className="codock-blockly-empty-pill codock-blockly-empty-pill--action" />
                <span className="codock-blockly-empty-pill codock-blockly-empty-pill--control" />
              </div>
              <div className="codock-blockly-empty-title">
                왼쪽 카테고리에서 블록을 클릭하거나 드래그해 시작해 보세요
              </div>
              <div className="codock-blockly-empty-sub">
                이벤트 블록을 먼저 배치하면 이후 클릭한 블록이 순서대로 자동 연결됩니다.
              </div>
              <div className="codock-blockly-empty-tags">
                <span className="codock-blockly-empty-tag">
                  <span
                    className="codock-blockly-empty-tag-dot"
                    style={{ backgroundColor: CODOCK_ENTRY_PALETTE.events.primary }}
                  />
                  UI 이벤트
                </span>
                <span className="codock-blockly-empty-tag">
                  <span
                    className="codock-blockly-empty-tag-dot"
                    style={{ backgroundColor: CODOCK_ENTRY_PALETTE.ui.primary }}
                  />
                  UI 조작
                </span>
                <span className="codock-blockly-empty-tag">
                  <span
                    className="codock-blockly-empty-tag-dot"
                    style={{ backgroundColor: CODOCK_ENTRY_PALETTE.control.primary }}
                  />
                  제어 · 반복
                </span>
                <span className="codock-blockly-empty-tag">
                  <span
                    className="codock-blockly-empty-tag-dot"
                    style={{ backgroundColor: CODOCK_ENTRY_PALETTE.system.primary }}
                  />
                  {isBodock ? 'Bo-dock SDK' : 'Node.js · NPM'}
                </span>
              </div>
            </div>
          </div>
        )}
        {onAddSdkExtension && (
          <button
            type="button"
            className="codock-blockly-add-ext-btn"
            data-testid="codock-add-sdk-ext-btn"
            onClick={() => {
              setExtError(null);
              setExtModalOpen(true);
            }}
            title="GitHub URL에서 선언적 codock-sdk.json 확장 불러오기"
          >
            + 확장(SDK) 추가{installedSdkExtensions.length > 0 ? ` (${installedSdkExtensions.length})` : ''}
          </button>
        )}
      </div>

      {extModalOpen && (
        <div
          className="codock-sdk-modal-backdrop"
          role="presentation"
          {...extModalBackdropProps}
        >
          <div
            ref={extModalRef}
            tabIndex={-1}
            className="codock-sdk-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="codock-sdk-modal-title"
            data-testid="codock-sdk-import-modal"
          >
            <div className="codock-sdk-modal-header">
              <h3 id="codock-sdk-modal-title">확장(SDK) 추가 — GitHub URL</h3>
              <button
                type="button"
                className="codock-sdk-modal-close"
                disabled={extLoading}
                onClick={() => !extLoading && setExtModalOpen(false)}
                title={extLoading ? '확장을 불러오는 중에는 닫을 수 없습니다.' : '닫기'}
                aria-label="닫기"
              >
                ×
              </button>
            </div>
            <p className="codock-sdk-modal-desc">
              GitHub 저장소 또는 <code>raw.githubusercontent.com</code>의 선언적{' '}
              <code>codock-sdk.json</code> URL을 입력하세요. 임의 JS 실행 없이 스키마 검증 후 블록함에 추가됩니다.
            </p>
            <form onSubmit={handleImportSdkExtension} className="codock-sdk-modal-form">
              <label htmlFor="codock-sdk-url-input" className="codock-sdk-modal-label">
                GitHub URL (https://github.com/owner/repo 또는 raw URL)
              </label>
              <input
                id="codock-sdk-url-input"
                type="url"
                className="codock-sdk-modal-input"
                data-testid="codock-sdk-url-input"
                value={extUrlInput}
                onChange={(e) => {
                  setExtUrlInput(e.target.value);
                  setExtError(null);
                }}
                placeholder="https://github.com/hiJiwho/bodock-sdk"
                disabled={extLoading}
                autoFocus
              />
              {normalizedExtPreview && (
                <div
                  className={
                    normalizedExtPreview.valid
                      ? 'codock-sdk-url-preview'
                      : 'codock-sdk-url-error'
                  }
                >
                  {normalizedExtPreview.valid
                    ? `로드 대상: ${normalizedExtPreview.rawUrl}`
                    : normalizedExtPreview.error}
                </div>
              )}
              {extError && (
                <div role="alert" className="codock-sdk-url-error" data-testid="codock-sdk-error">
                  {extError}
                </div>
              )}
              <div className="codock-sdk-modal-actions">
                <button
                  type="button"
                  className="codock-sdk-btn-secondary"
                  onClick={() => setExtModalOpen(false)}
                  disabled={extLoading}
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="codock-sdk-btn-primary"
                  data-testid="codock-sdk-submit-btn"
                  disabled={extLoading || !extUrlInput.trim()}
                >
                  {extLoading ? '검증 및 불러오는 중…' : '불러오기'}
                </button>
              </div>
            </form>

            {installedSdkExtensions.length > 0 && (
              <div className="codock-sdk-installed-list">
                <div className="codock-sdk-installed-title">
                  추가된 확장 ({installedSdkExtensions.length}/{MAX_EXTENSIONS_PER_PROJECT})
                </div>
                {installedSdkExtensions.map((ext) => (
                  <div key={ext.manifest.id} className="codock-sdk-installed-item">
                    <div>
                      <strong>{ext.manifest.name}</strong>{' '}
                      <span className="codock-sdk-installed-ver">
                        ({ext.manifest.id}@{ext.manifest.version} · 블록 {ext.manifest.blocks.length}개)
                      </span>
                    </div>
                    {onRemoveSdkExtension && (
                      <button
                        type="button"
                        className="codock-sdk-remove-btn"
                        onClick={() => onRemoveSdkExtension(ext.manifest.id)}
                      >
                        제거
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
