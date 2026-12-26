export interface ExportAbortRegistration {
  requestId: string;
  controller: AbortController;
  signal: AbortSignal;
  cleanup: () => void;
}

/**
 * Tracks in-flight Electron export AbortControllers keyed by renderer-provided requestId
 * so `export:cancel` IPC calls can propagate cancellation to active exporters.
 */
const PENDING_CANCEL_TTL_MS = 30_000;
const MAX_PENDING_CANCELS = 256;

export class ExportCancelRegistry {
  private readonly controllers = new Map<string, AbortController>();
  private readonly pendingCancels = new Map<string, number>();
  private anonSeq = 0;

  private prunePendingCancels(now = Date.now()): void {
    for (const [k, ts] of this.pendingCancels.entries()) {
      if (now - ts > PENDING_CANCEL_TTL_MS || now < ts) {
        this.pendingCancels.delete(k);
      }
    }
    while (this.pendingCancels.size > MAX_PENDING_CANCELS) {
      const oldest = this.pendingCancels.keys().next().value;
      if (oldest === undefined) break;
      this.pendingCancels.delete(oldest);
    }
  }

  register(requestId?: string): ExportAbortRegistration {
    const normalized = typeof requestId === 'string' ? requestId.trim() : '';
    const isAnon = !normalized;
    const seq = isAnon ? ++this.anonSeq : 0;
    const publicId = isAnon ? `__anon_export_${seq}` : normalized;
    const id = isAnon ? `anon:${seq}` : `req:${normalized}`;
    const existing = this.controllers.get(id);
    const controller = new AbortController();

    // CDK-R54-04: honor cancel-before-register tombstones so early export:cancel is never dropped
    let preCanceled = false;
    if (!isAnon) {
      this.prunePendingCancels();
      if (this.pendingCancels.delete(id)) {
        preCanceled = true;
      }
    }

    if (preCanceled) {
      try {
        controller.abort();
      } catch {
        // isolate abort listener errors
      }
    } else {
      this.controllers.set(id, controller);
    }

    if (existing) {
      try {
        existing.abort();
      } catch {
        // isolate abort listener errors
      }
    }

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (this.controllers.get(id) === controller) {
        this.controllers.delete(id);
      }
    };

    return { requestId: publicId, controller, signal: controller.signal, cleanup };
  }

  cancel(requestId: string): boolean {
    const normalized = typeof requestId === 'string' ? requestId.trim() : '';
    if (!normalized) return false;
    const mapKey = `req:${normalized}`;
    const controller = this.controllers.get(mapKey);
    if (!controller) {
      this.prunePendingCancels();
      this.pendingCancels.set(mapKey, Date.now());
      this.prunePendingCancels();
      return false;
    }
    this.controllers.delete(mapKey);
    try {
      controller.abort();
    } catch {
      // isolate abort listener errors so cancel() stays consistent with register()/cancelAll()
    }
    return true;
  }

  has(requestId: string): boolean {
    const normalized = typeof requestId === 'string' ? requestId.trim() : '';
    return normalized ? this.controllers.has(`req:${normalized}`) : false;
  }

  get size(): number {
    return this.controllers.size;
  }

  cancelAll(): number {
    const entries = Array.from(this.controllers.values());
    this.controllers.clear();
    for (const ctrl of entries) {
      try {
        ctrl.abort();
      } catch {
        // ensure remaining controllers are aborted
      }
    }
    return entries.length;
  }
}
