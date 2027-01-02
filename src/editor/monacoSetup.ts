import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/editor/browser/coreCommands';
import 'monaco-editor/editor/contrib/find/browser/findController';
import 'monaco-editor/editor/contrib/suggest/browser/suggestController';
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching';
import 'monaco-editor/editor/contrib/comment/browser/comment';
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution';
import 'monaco-editor/language/typescript/monaco.contribution';
// monaco-editor 0.58: the TypeScript language defaults moved out of `monaco.languages.typescript`
// (now a deprecated stub) to this typed module namespace — see registerCodockMonacoTypes().
import {
  javascriptDefaults as monacoJsDefaults,
  typescriptDefaults as monacoTsDefaults,
  ScriptTarget as MonacoScriptTarget,
  ModuleResolutionKind as MonacoModuleResolutionKind,
  getTypeScriptWorker as getMonacoTypeScriptWorker,
} from 'monaco-editor/languages/features/typescript/register';
import 'monaco-editor/language/json/monaco.contribution';
import 'monaco-editor/language/css/monaco.contribution';
import 'monaco-editor/language/html/monaco.contribution';
import 'monaco-editor/languages/definitions/typescript/register';
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/definitions/css/register';
import 'monaco-editor/languages/definitions/html/register';
import 'monaco-editor/languages/definitions/dart/register';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import {
  registerExternalTsTranspiler,
  type ExternalTsTranspiler,
} from '../../sdk/ts-transpiler-browser';
import { CODOCK_MONACO_DTS } from './codockMonacoTypes';

export const CODOCK_SDK_DTS_URI = 'ts:filename/codock-sdk.d.ts';

const MONACO_TRANSPILE_SCRATCH_PREFIX = 'codock://internal/__codock_transpile_';
const MONACO_TRANSPILE_TIMEOUT_MS = 2500;

let monacoConfigured = false;
let monacoTsWorkerTranspilerRegistered = false;
let codockMonacoTypesRegistered = false;

export interface MonacoTsWorkerLike {
  Uri: { parse: (value: string) => { toString: () => string } };
  editor: {
    getModel: (uri: unknown) => { setValue: (v: string) => void; dispose?: () => void } | null;
    createModel: (
      value: string,
      language: string,
      uri: unknown
    ) => { setValue: (v: string) => void; dispose?: () => void };
  };
  languages?: {
    typescript?: {
      getTypeScriptWorker?: () => Promise<
        (...uris: unknown[]) => Promise<{
          getEmitOutput: (
            fileName: string
          ) => Promise<{ emitSkipped?: boolean; outputFiles?: Array<{ name: string; text: string }> }>;
        }>
      >;
    };
  };
}

type MonacoGetTypeScriptWorker = NonNullable<
  NonNullable<NonNullable<MonacoTsWorkerLike['languages']>['typescript']>['getTypeScriptWorker']
>;

interface MonacoTypeScriptLangDefaults {
  ScriptTarget?: { ES2020?: number };
  ModuleResolutionKind?: { NodeJs?: number };
  typescriptDefaults?: {
    setEagerModelSync?: (value: boolean) => void;
    setCompilerOptions?: (options: Record<string, unknown>) => void;
    getCompilerOptions?: () => Record<string, unknown>;
    addExtraLib?: (content: string, filePath?: string) => unknown;
  };
  javascriptDefaults?: {
    setEagerModelSync?: (value: boolean) => void;
    addExtraLib?: (content: string, filePath?: string) => unknown;
  };
}

/**
 * Resolves the monaco-editor TypeScript language defaults.
 * monaco-editor <= 0.4x exposed them at `monaco.languages.typescript.typescriptDefaults`;
 * 0.58 removed that path (it is now `{ deprecated: true }`) and exports the defaults from
 * `monaco-editor/languages/features/typescript/register` instead. Legacy shapes are still
 * honoured first so existing unit-test doubles and older Monaco builds keep working.
 */
function resolveTypeScriptLangDefaults(
  monacoApi?: { languages?: { typescript?: MonacoTypeScriptLangDefaults } } | null
): MonacoTypeScriptLangDefaults {
  const legacy = monacoApi?.languages?.typescript;
  if (legacy?.typescriptDefaults && typeof legacy.typescriptDefaults.addExtraLib === 'function') {
    return legacy;
  }
  return {
    ScriptTarget: { ES2020: MonacoScriptTarget.ES2020 },
    ModuleResolutionKind: { NodeJs: MonacoModuleResolutionKind.NodeJs },
    typescriptDefaults: monacoTsDefaults as unknown as MonacoTypeScriptLangDefaults['typescriptDefaults'],
    javascriptDefaults: monacoJsDefaults as unknown as MonacoTypeScriptLangDefaults['javascriptDefaults'],
  };
}

/** Adds the ambient `codock` runtime declarations to Monaco's TypeScript/JavaScript defaults. */
export function addCodockMonacoExtraLib(
  monacoApi?: { languages?: { typescript?: MonacoTypeScriptLangDefaults } } | null
): boolean {
  try {
    const tsLang = resolveTypeScriptLangDefaults(monacoApi);
    const tsDefaults = tsLang.typescriptDefaults;
    if (!tsDefaults || typeof tsDefaults.addExtraLib !== 'function') return false;
    tsDefaults.addExtraLib(CODOCK_MONACO_DTS, CODOCK_SDK_DTS_URI);
    tsLang.javascriptDefaults?.addExtraLib?.(CODOCK_MONACO_DTS, CODOCK_SDK_DTS_URI);
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates a serialized TS transpiler backed by Monaco's already-loaded TypeScript worker.
 * Returns `null` on timeout or worker error so callers fall back cleanly to `import('typescript')`.
 */
export function createMonacoTsWorkerTranspiler(
  monacoApi: MonacoTsWorkerLike,
  timeoutMs = MONACO_TRANSPILE_TIMEOUT_MS
): ExternalTsTranspiler {
  const safeTimeoutMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : MONACO_TRANSPILE_TIMEOUT_MS;
  let queue: Promise<void> = Promise.resolve();
  let requestSeq = 0;

  return (tsCode: string): Promise<string | null> => {
    const run = async (): Promise<string | null> => {
      const getWorkerFactory = monacoApi.languages?.typescript?.getTypeScriptWorker;
      if (typeof getWorkerFactory !== 'function') return null;

      let timer: ReturnType<typeof setTimeout> | undefined;
      let model: { setValue: (v: string) => void; dispose?: () => void } | null = null;
      let disposed = false;
      const disposeModel = () => {
        if (disposed || !model) return;
        disposed = true;
        try {
          model.dispose?.();
        } catch {
          // ignore disposal errors
        }
      };

      try {
        const uri = monacoApi.Uri.parse(`${MONACO_TRANSPILE_SCRATCH_PREFIX}${++requestSeq}__.ts`);
        const existing = monacoApi.editor.getModel(uri);
        if (existing) {
          existing.dispose?.();
        }
        model = monacoApi.editor.createModel(tsCode, 'typescript', uri);

        let emitSettled = false;
        const emitPromise = (async () => {
          const workerFactory = await getWorkerFactory();
          const client = await workerFactory(uri);
          return client.getEmitOutput(uri.toString());
        })().finally(() => {
          emitSettled = true;
          disposeModel();
        });

        const timeoutPromise = new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), safeTimeoutMs);
        });

        const output = await Promise.race([emitPromise, timeoutPromise]);
        if (!output) {
          // Timed out while emitPromise may still be reading the isolated model:
          // leave disposal to emitPromise.finally() and suppress unhandled rejections.
          void emitPromise.catch(() => {});
          return null;
        }
        if (emitSettled) {
          disposeModel();
        }
        if (output.emitSkipped || !Array.isArray(output.outputFiles)) {
          return null;
        }
        const jsFile = output.outputFiles.find((f) => f.name.endsWith('.js'));
        return typeof jsFile?.text === 'string' ? jsFile.text : null;
      } catch {
        disposeModel();
        return null;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };

    const resultPromise = queue.then(run, run);
    queue = resultPromise.then(
      () => undefined,
      () => undefined
    );
    return resultPromise;
  };
}

export function registerMonacoTsWorkerTranspiler(
  monacoApi: MonacoTsWorkerLike = monaco as unknown as MonacoTsWorkerLike
): void {
  if (monacoTsWorkerTranspilerRegistered) return;
  const legacyGetWorker = monacoApi?.languages?.typescript?.getTypeScriptWorker;
  const getTypeScriptWorker: MonacoGetTypeScriptWorker | undefined =
    typeof legacyGetWorker === 'function'
      ? legacyGetWorker
      : (getMonacoTypeScriptWorker as unknown as MonacoGetTypeScriptWorker);
  if (typeof getTypeScriptWorker !== 'function') return;
  const api: MonacoTsWorkerLike =
    typeof legacyGetWorker === 'function'
      ? monacoApi
      : {
          Uri: monacoApi.Uri,
          editor: monacoApi.editor,
          languages: { typescript: { getTypeScriptWorker } },
        };
  registerExternalTsTranspiler(createMonacoTsWorkerTranspiler(api));
  monacoTsWorkerTranspilerRegistered = true;
}

export function ensureLocalMonacoConfigured(): void {
  if (monacoConfigured) return;

  const globalScope = globalThis as typeof globalThis & {
    MonacoEnvironment?: {
      getWorker: (_workerId: string, label: string) => Worker;
    };
  };

  globalScope.MonacoEnvironment = {
    getWorker(_workerId: string, label: string): Worker {
      if (label === 'json') {
        return new jsonWorker();
      }
      if (label === 'css' || label === 'scss' || label === 'less') {
        return new cssWorker();
      }
      if (label === 'html' || label === 'handlebars' || label === 'razor') {
        return new htmlWorker();
      }
      if (label === 'typescript' || label === 'javascript') {
        return new tsWorker();
      }
      return new editorWorker();
    },
  };

  loader.config({ monaco });
  registerCodockMonacoTypes(monaco as unknown as Parameters<typeof registerCodockMonacoTypes>[0]);
  monacoConfigured = true;
}

/**
 * Registers ambient `codock` runtime declarations on both TypeScript and JavaScript
 * Monaco language defaults with eager model sync so starter `app.ts` has zero red squiggles.
 */
export function registerCodockMonacoTypes(
  monacoApi: {
    languages?: {
      typescript?: MonacoTypeScriptLangDefaults;
    };
  } = monaco as unknown as {
    languages?: {
      typescript?: MonacoTypeScriptLangDefaults;
    };
  },
): boolean {
  if (codockMonacoTypesRegistered) return true;
  const tsLang = resolveTypeScriptLangDefaults(monacoApi);
  const tsDefaults = tsLang?.typescriptDefaults;
  if (!tsDefaults || typeof tsDefaults.addExtraLib !== 'function') return false;
  try {
    tsDefaults.setEagerModelSync?.(true);
    const prevOpts = typeof tsDefaults.getCompilerOptions === 'function' ? tsDefaults.getCompilerOptions() : {};
    tsDefaults.setCompilerOptions?.({
      ...prevOpts,
      allowNonTsExtensions: true,
      noEmit: true,
      ...(tsLang?.ScriptTarget?.ES2020 !== undefined ? { target: tsLang.ScriptTarget.ES2020 } : {}),
      ...(tsLang?.ModuleResolutionKind?.NodeJs !== undefined
        ? { moduleResolution: tsLang.ModuleResolutionKind.NodeJs }
        : {}),
    });
    tsDefaults.addExtraLib(CODOCK_MONACO_DTS, CODOCK_SDK_DTS_URI);
    tsLang?.javascriptDefaults?.setEagerModelSync?.(true);
    tsLang?.javascriptDefaults?.addExtraLib?.(CODOCK_MONACO_DTS, CODOCK_SDK_DTS_URI);
    codockMonacoTypesRegistered = true;
    return true;
  } catch {
    return false;
  }
}

ensureLocalMonacoConfigured();
