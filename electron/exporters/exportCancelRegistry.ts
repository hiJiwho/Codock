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
export class ExportCancelRegistry {
  private readonly controllers = new Map<string, AbortController>();
  private anonSeq = 0;

  register(requestId?: string): ExportAbortRegistration {
    const normalized = typeof requestId === 'string' ? requestId.trim() : '';
    const id = normalized || `__anon_export_${++this.anonSeq}`;
    const existing = this.controllers.get(id);
    const controller = new AbortController();
    this.controllers.set(id, controller);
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

    return { requestId: id, controller, signal: controller.signal, cleanup };
  }

  cancel(requestId: string): boolean {
    const normalized = typeof requestId === 'string' ? requestId.trim() : '';
    if (!normalized) return false;
    const controller = this.controllers.get(normalized);
    if (!controller) return false;
    this.controllers.delete(normalized);
    try {
      controller.abort();
    } catch {
      // isolate abort listener errors so cancel() stays consistent with register()/cancelAll()
    }
    return true;
  }

  has(requestId: string): boolean {
    const normalized = typeof requestId === 'string' ? requestId.trim() : '';
    return normalized ? this.controllers.has(normalized) : false;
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
