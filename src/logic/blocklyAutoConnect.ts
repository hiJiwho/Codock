export const INPUT_TYPE_VALUE = 1;
export const INPUT_TYPE_STATEMENT = 3;

export const CONNECTION_TYPE_INPUT_VALUE = 1;
export const CONNECTION_TYPE_OUTPUT_VALUE = 2;
export const CONNECTION_TYPE_NEXT_STATEMENT = 3;
export const CONNECTION_TYPE_PREVIOUS_STATEMENT = 4;

export const DEFAULT_BLOCK_WIDTH = 220;
export const DEFAULT_BLOCK_HEIGHT = 56;
export const DEFAULT_PLACEMENT_MARGIN = 24;

export interface BoundingBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ConnectableConnection {
  type?: number;
  isConnected(): boolean;
  connect(otherConnection: ConnectableConnection): boolean | void;
  targetBlock?(): ConnectableBlock | null;
}

export interface ConnectableInput {
  name?: string;
  type: number;
  connection: ConnectableConnection | null;
}

export interface ConnectableBlock {
  id: string;
  type?: string;
  previousConnection: ConnectableConnection | null;
  nextConnection: ConnectableConnection | null;
  outputConnection: ConnectableConnection | null;
  inputList: ConnectableInput[];
  getParent?(): ConnectableBlock | null;
  isShadow?(): boolean;
  isDisposed?(): boolean;
  isInsertionMarker?(): boolean;
  getBoundingRectangle?(): BoundingBox;
  getRelativeToSurfaceXY(): { x: number; y: number };
  moveBy(dx: number, dy: number): void;
  select?(): void;
}

export interface ConnectionCheckerLike {
  canConnect(
    a: ConnectableConnection | null,
    b: ConnectableConnection | null,
    isDragging: boolean
  ): boolean;
}

export interface AutoConnectWorkspace {
  isClearing?: boolean;
  isDragging?(): boolean;
  getBlockById(id: string): ConnectableBlock | null;
  getTopBlocks(ordered?: boolean): ConnectableBlock[];
  connectionChecker?: ConnectionCheckerLike;
}

export interface BlocklyEventLike {
  type: string;
  isUiEvent?: boolean;
  recordUndo?: boolean;
  group?: string;
  blockId?: string;
  ids?: string[];
  newElementId?: string | null;
  isStart?: boolean;
}

export type AutoConnectSlotKind = 'statement-input' | 'next' | 'value-input';

export interface CompatibleConnectionMatch {
  targetConnection: ConnectableConnection;
  newConnection: ConnectableConnection;
  slotKind: AutoConnectSlotKind;
  targetBlock?: ConnectableBlock;
}

export type AutoConnectResult =
  | {
      outcome: 'connected';
      slotKind: AutoConnectSlotKind;
      targetBlockId: string;
      newBlockId: string;
      nextTargetBlockId: string;
    }
  | {
      outcome: 'placed';
      moved: boolean;
      x: number;
      y: number;
      newBlockId: string;
      nextTargetBlockId: string;
    };

export interface PlacementOptions {
  margin?: number;
  maxColumnHeight?: number;
  maxColumns?: number;
}

export interface ClickAutoConnectControllerOptions {
  getSelectedBlock?: () => ConnectableBlock | null;
  runInEventGroup?: (group: string, fn: () => void) => void;
  margin?: number;
}

export interface ClickAutoConnectController {
  handleEvent(ev: BlocklyEventLike): AutoConnectResult | null;
  setLoading(loading: boolean): void;
  getLastTargetBlockId(): string | null;
  setLastTargetBlockId(id: string | null): void;
}

/**
 * Returns true if the target connection is empty (disconnected, or occupied only by a shadow block).
 */
export function isConnectionAvailable(
  conn: ConnectableConnection | null | undefined
): conn is ConnectableConnection {
  if (!conn) return false;
  if (!conn.isConnected()) return true;
  const target = conn.targetBlock?.();
  return Boolean(target && target.isShadow?.());
}

/**
 * Checks whether targetConn can safely and compatibly accept newConn.
 */
export function canConnectSafely(
  workspace: AutoConnectWorkspace,
  targetConn: ConnectableConnection | null | undefined,
  newConn: ConnectableConnection | null | undefined
): boolean {
  if (!isConnectionAvailable(targetConn) || !newConn || newConn.isConnected()) {
    return false;
  }
  if (workspace.connectionChecker) {
    return workspace.connectionChecker.canConnect(targetConn, newConn, false);
  }
  return true;
}

/**
 * Finds the first empty compatible connection slot on targetBlock for newBlock.
 * Priority:
 * 1. If newBlock is a statement block (has previousConnection):
 *    a) Empty compatible statement inputs (e.g. DO) in inputList order
 *    b) Empty compatible nextConnection (walking down the nextConnection chain to its tail)
 * 2. If newBlock is a value block (has outputConnection):
 *    a) Empty compatible value inputs in inputList order
 */
export function findCompatibleTargetConnection(
  workspace: AutoConnectWorkspace,
  targetBlock: ConnectableBlock | null | undefined,
  newBlock: ConnectableBlock | null | undefined
): CompatibleConnectionMatch | null {
  if (!targetBlock || !newBlock) return null;
  if (targetBlock === newBlock || targetBlock.id === newBlock.id) return null;
  if (targetBlock.isDisposed?.() || newBlock.isDisposed?.()) return null;
  if (targetBlock.isShadow?.() || newBlock.isShadow?.()) return null;
  if (newBlock.getParent?.()) return null;

  const prevConn = newBlock.previousConnection;
  if (prevConn && !prevConn.isConnected()) {
    for (const input of targetBlock.inputList) {
      const isStatementInput =
        input.type === INPUT_TYPE_STATEMENT ||
        input.connection?.type === CONNECTION_TYPE_NEXT_STATEMENT;
      if (!isStatementInput || !input.connection) continue;
      if (canConnectSafely(workspace, input.connection, prevConn)) {
        return {
          targetConnection: input.connection,
          newConnection: prevConn,
          slotKind: 'statement-input',
          targetBlock,
        };
      }
    }

    // Walk down the nextConnection chain to find the tail block with an available nextConnection.
    const visited = new Set<string>();
    let current: ConnectableBlock | null | undefined = targetBlock;
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      if (
        current.id !== newBlock.id &&
        !current.isDisposed?.() &&
        !current.isShadow?.() &&
        canConnectSafely(workspace, current.nextConnection, prevConn)
      ) {
        return {
          targetConnection: current.nextConnection!,
          newConnection: prevConn,
          slotKind: 'next',
          targetBlock: current,
        };
      }
      if (!current.nextConnection || !current.nextConnection.isConnected()) {
        break;
      }
      const nextBlock: ConnectableBlock | null | undefined = current.nextConnection.targetBlock?.();
      if (!nextBlock || nextBlock.isDisposed?.() || nextBlock.isShadow?.()) {
        break;
      }
      current = nextBlock;
    }
  }

  const outConn = newBlock.outputConnection;
  if (outConn && !outConn.isConnected()) {
    for (const input of targetBlock.inputList) {
      const isValueInput =
        input.type === INPUT_TYPE_VALUE ||
        input.connection?.type === CONNECTION_TYPE_INPUT_VALUE;
      if (!isValueInput || !input.connection) continue;
      if (canConnectSafely(workspace, input.connection, outConn)) {
        return {
          targetConnection: input.connection,
          newConnection: outConn,
          slotKind: 'value-input',
          targetBlock,
        };
      }
    }
  }

  return null;
}

/**
 * Returns true if the block has any nextConnection or connectable input slots
 * so that subsequent click-added blocks can attach to it.
 */
export function canAcceptFurtherConnections(block: ConnectableBlock): boolean {
  if (block.nextConnection) return true;
  return block.inputList.some((input) => input.connection !== null);
}

/**
 * Computes a bounding box for a block, using getBoundingRectangle() when rendered
 * and falling back to getRelativeToSurfaceXY() + default dimensions in headless workspaces.
 */
export function getBlockBoundingBox(block: ConnectableBlock): BoundingBox {
  if (typeof block.getBoundingRectangle === 'function') {
    const rect = block.getBoundingRectangle();
    if (
      rect &&
      Number.isFinite(rect.left) &&
      Number.isFinite(rect.top) &&
      Number.isFinite(rect.right) &&
      Number.isFinite(rect.bottom)
    ) {
      const width = rect.right - rect.left;
      const height = rect.bottom - rect.top;
      return {
        left: rect.left,
        top: rect.top,
        right: rect.left + (width > 0 ? width : DEFAULT_BLOCK_WIDTH),
        bottom: rect.top + (height > 0 ? height : DEFAULT_BLOCK_HEIGHT),
      };
    }
  }

  const xy = block.getRelativeToSurfaceXY();
  const x = Number.isFinite(xy.x) ? xy.x : 0;
  const y = Number.isFinite(xy.y) ? xy.y : 0;
  return {
    left: x,
    top: y,
    right: x + DEFAULT_BLOCK_WIDTH,
    bottom: y + DEFAULT_BLOCK_HEIGHT,
  };
}

/**
 * Checks whether two bounding boxes overlap (including optional spacing margin).
 */
export function boxesOverlap(
  a: BoundingBox,
  b: BoundingBox,
  margin: number = DEFAULT_PLACEMENT_MARGIN
): boolean {
  const safeMargin = Number.isFinite(margin) && margin >= 0 ? margin : DEFAULT_PLACEMENT_MARGIN;
  return (
    a.left < b.right + safeMargin &&
    a.right + safeMargin > b.left &&
    a.top < b.bottom + safeMargin &&
    a.bottom + safeMargin > b.top
  );
}

/**
 * Finds a non-overlapping top-left coordinate for a newly created block given
 * the bounding boxes of existing top-level blocks on the workspace.
 */
export function findNonOverlappingPosition(
  newBox: BoundingBox,
  existingBoxes: BoundingBox[],
  options: PlacementOptions = {}
): { x: number; y: number } {
  const margin = options.margin ?? DEFAULT_PLACEMENT_MARGIN;
  const maxColumnHeight = options.maxColumnHeight ?? 640;
  const maxColumns = options.maxColumns ?? 20;

  const width = Math.max(1, newBox.right - newBox.left);
  const height = Math.max(1, newBox.bottom - newBox.top);

  if (existingBoxes.length === 0) {
    return { x: newBox.left, y: newBox.top };
  }

  const overlapsAny = (candidate: BoundingBox) =>
    existingBoxes.some((box) => boxesOverlap(candidate, box, margin));

  if (!overlapsAny(newBox)) {
    return { x: newBox.left, y: newBox.top };
  }

  const baseX = Math.max(margin, newBox.left);
  const baseY = Math.max(margin, newBox.top);
  const columnStep = Math.max(width + margin, 260);

  for (let col = 0; col < maxColumns; col++) {
    const x = baseX + col * columnStep;
    let y = baseY;

    for (let step = 0; step <= existingBoxes.length + 1; step++) {
      const candidate: BoundingBox = {
        left: x,
        top: y,
        right: x + width,
        bottom: y + height,
      };

      const colliding = existingBoxes.filter((box) => boxesOverlap(candidate, box, margin));
      if (colliding.length === 0) {
        return { x, y };
      }

      const maxBottom = Math.max(...colliding.map((box) => box.bottom));
      y = maxBottom + margin;
      if (y - baseY > maxColumnHeight) {
        break;
      }
    }
  }

  const maxRight = Math.max(...existingBoxes.map((box) => box.right));
  return { x: maxRight + margin, y: baseY };
}

/**
 * Moves newBlock to a non-overlapping empty area if it overlaps any existing top-level block.
 */
export function placeBlockInEmptySpace(
  workspace: AutoConnectWorkspace,
  newBlock: ConnectableBlock,
  options: PlacementOptions = {}
): { moved: boolean; x: number; y: number } {
  const newBox = getBlockBoundingBox(newBlock);
  const otherBoxes = workspace
    .getTopBlocks(false)
    .filter(
      (b) =>
        b !== newBlock &&
        b.id !== newBlock.id &&
        !b.isDisposed?.() &&
        !b.isShadow?.() &&
        !b.isInsertionMarker?.()
    )
    .map((b) => getBlockBoundingBox(b));

  const target = findNonOverlappingPosition(newBox, otherBoxes, options);
  const dx = target.x - newBox.left;
  const dy = target.y - newBox.top;
  const moved = Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5;

  if (moved) {
    newBlock.moveBy(dx, dy);
  }

  return { moved, x: target.x, y: target.y };
}

/**
 * Attempts to auto-connect newBlock to an empty compatible slot on targetBlock (or the first
 * matching block in a prioritized candidate list).
 * Falls back to placing newBlock in a non-overlapping empty area if no slot is available.
 */
export function tryAutoConnectOrPlace(
  workspace: AutoConnectWorkspace,
  newBlock: ConnectableBlock,
  targetBlockOrCandidates: ConnectableBlock | ConnectableBlock[] | null,
  options: PlacementOptions = {}
): AutoConnectResult {
  const candidates = Array.isArray(targetBlockOrCandidates)
    ? targetBlockOrCandidates
    : targetBlockOrCandidates
      ? [targetBlockOrCandidates]
      : [];

  for (const candidate of candidates) {
    const match = findCompatibleTargetConnection(workspace, candidate, newBlock);
    if (match) {
      try { match.targetConnection.connect(match.newConnection); } catch { continue; }
      const resolvedTarget = match.targetBlock ?? candidate;
      const nextTargetBlockId = canAcceptFurtherConnections(newBlock)
        ? newBlock.id
        : resolvedTarget.id;
      return {
        outcome: 'connected',
        slotKind: match.slotKind,
        targetBlockId: resolvedTarget.id,
        newBlockId: newBlock.id,
        nextTargetBlockId,
      };
    }
  }

  const placed = placeBlockInEmptySpace(workspace, newBlock, options);
  return {
    outcome: 'placed',
    moved: placed.moved,
    x: placed.x,
    y: placed.y,
    newBlockId: newBlock.id,
    nextTargetBlockId: newBlock.id,
  };
}

/**
 * Creates a stateful event controller for Blockly workspace change listeners
 * that auto-connects click-created flyout blocks while ignoring drags, undo/redo, and bulk loads.
 */
export function createClickAutoConnectController(
  workspace: AutoConnectWorkspace,
  options: ClickAutoConnectControllerOptions = {}
): ClickAutoConnectController {
  let isLoading = false;
  let isDraggingEvent = false;
  let lastTargetBlockId: string | null = null;
  let keepLastTargetOnDeselect = false;

  const isValidWorkspaceBlock = (
    block: ConnectableBlock | null | undefined
  ): block is ConnectableBlock => {
    if (!block) return false;
    if (block.isDisposed?.() || block.isShadow?.() || block.isInsertionMarker?.()) {
      return false;
    }
    return workspace.getBlockById(block.id) === block;
  };

  const resolveTargetCandidates = (excludeId: string): ConnectableBlock[] => {
    const candidates: ConnectableBlock[] = [];
    const seen = new Set<string>([excludeId]);

    const addCandidate = (block: ConnectableBlock | null | undefined) => {
      if (!isValidWorkspaceBlock(block) || seen.has(block.id)) {
        return;
      }
      seen.add(block.id);
      candidates.push(block);
    };

    const addAncestors = (block: ConnectableBlock | null | undefined) => {
      const visited = new Set<string>();
      let current = block?.getParent?.();
      while (current && !visited.has(current.id)) {
        visited.add(current.id);
        addCandidate(current);
        current = current.getParent?.();
      }
    };

    const selected = options.getSelectedBlock?.();
    if (isValidWorkspaceBlock(selected) && selected.id !== excludeId) {
      addCandidate(selected);
    }

    const lastTarget =
      lastTargetBlockId && lastTargetBlockId !== excludeId
        ? workspace.getBlockById(lastTargetBlockId)
        : null;
    if (isValidWorkspaceBlock(lastTarget)) {
      addCandidate(lastTarget);
    }

    if (isValidWorkspaceBlock(selected) && selected.id !== excludeId) {
      addAncestors(selected);
    }
    if (isValidWorkspaceBlock(lastTarget)) {
      addAncestors(lastTarget);
    }

    return candidates;
  };

  const handleEvent = (ev: BlocklyEventLike): AutoConnectResult | null => {
    if (ev.type === 'drag') {
      isDraggingEvent = Boolean(ev.isStart);
      return null;
    }

    if (ev.type === 'finished_loading') {
      isLoading = false;
      return null;
    }

    if (ev.type === 'toolbox_item_select') {
      keepLastTargetOnDeselect = true;
      return null;
    }

    if (ev.type === 'selected') {
      if (ev.newElementId) {
        keepLastTargetOnDeselect = false;
        const selected = workspace.getBlockById(ev.newElementId);
        if (isValidWorkspaceBlock(selected)) {
          lastTargetBlockId = selected.id;
        }
      } else if (keepLastTargetOnDeselect) {
        keepLastTargetOnDeselect = false;
      } else {
        lastTargetBlockId = null;
      }
      return null;
    }

    if (ev.type === 'delete') {
      if (lastTargetBlockId) {
        const deletedIds = new Set<string>(ev.ids ?? []);
        if (ev.blockId) deletedIds.add(ev.blockId);
        if (deletedIds.has(lastTargetBlockId)) {
          lastTargetBlockId = null;
        }
      }
      return null;
    }

    if (ev.type !== 'create') {
      return null;
    }

    // Never intercept UI events, workspace loading/clearing, undo/redo, or active drags.
    if (ev.isUiEvent) return null;
    if (isLoading || workspace.isClearing) return null;
    if (ev.recordUndo === false) return null;
    if (isDraggingEvent || workspace.isDragging?.()) return null;

    // Identify single newly created non-shadow block (guards against bulk load/paste).
    let createdBlockId: string | undefined;
    if (Array.isArray(ev.ids) && ev.ids.length > 0) {
      const nonShadowIds = ev.ids.filter((id) => {
        const b = workspace.getBlockById(id);
        return Boolean(b && !b.isDisposed?.() && !b.isShadow?.());
      });
      if (nonShadowIds.length !== 1) return null;
      createdBlockId = nonShadowIds[0];
    } else {
      createdBlockId = ev.blockId;
    }

    if (!createdBlockId) return null;
    const newBlock = workspace.getBlockById(createdBlockId);
    if (!isValidWorkspaceBlock(newBlock) || newBlock.getParent?.()) {
      return null;
    }

    keepLastTargetOnDeselect = false;
    const targetCandidates = resolveTargetCandidates(newBlock.id);
    let result: AutoConnectResult | null = null;

    const execute = () => {
      result = tryAutoConnectOrPlace(workspace, newBlock, targetCandidates, {
        margin: options.margin,
      });
    };

    if (ev.group && options.runInEventGroup) {
      options.runInEventGroup(ev.group, execute);
    } else {
      execute();
    }

    if (result) {
      const finalResult = result as AutoConnectResult;
      lastTargetBlockId = finalResult.nextTargetBlockId;
      const nextTargetBlock = workspace.getBlockById(finalResult.nextTargetBlockId);
      if (isValidWorkspaceBlock(nextTargetBlock)) {
        nextTargetBlock.select?.();
      }
    }

    return result;
  };

  return {
    handleEvent,
    setLoading(loading: boolean) {
      isLoading = loading;
    },
    getLastTargetBlockId() {
      return lastTargetBlockId;
    },
    setLastTargetBlockId(id: string | null) {
      lastTargetBlockId = id;
      keepLastTargetOnDeselect = false;
    },
  };
}
