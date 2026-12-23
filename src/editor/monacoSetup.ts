import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/editor/browser/coreCommands';
import 'monaco-editor/editor/contrib/find/browser/findController';
import 'monaco-editor/editor/contrib/suggest/browser/suggestController';
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching';
import 'monaco-editor/editor/contrib/comment/browser/comment';
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution';
import 'monaco-editor/language/typescript/monaco.contribution';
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

const MONACO_TRANSPILE_SCRATCH_URI = 'codock://internal/__codock_transpile__.ts';
const MONACO_TRANSPILE_TIMEOUT_MS = 2500;

let monacoConfigured = false;
let monacoTsWorkerTranspilerRegistered = false;

export interface MonacoTsWorkerLike {
  Uri: { parse: (value: string) => { toString: () => string } };
  editor: {
    getModel: (uri: unknown) => { setValue: (v: string) => void } | null;
    createModel: (
      value: string,
      language: string,
      uri: unknown
    ) => { setValue: (v: string) => void };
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

/**
 * Creates a serialized TS transpiler backed by Monaco's already-loaded TypeScript worker.
 * Returns `null` on timeout or worker error so callers fall back cleanly to `import('typescript')`.
 */
export function createMonacoTsWorkerTranspiler(
  monacoApi: MonacoTsWorkerLike,
  timeoutMs = MONACO_TRANSPILE_TIMEOUT_MS
): ExternalTsTranspiler {
  let queue: Promise<void> = Promise.resolve();

  return (tsCode: string): Promise<string | null> => {
    const run = async (): Promise<string | null> => {
      const getWorkerFactory = monacoApi.languages?.typescript?.getTypeScriptWorker;
      if (typeof getWorkerFactory !== 'function') return null;

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const uri = monacoApi.Uri.parse(MONACO_TRANSPILE_SCRATCH_URI);
        let model = monacoApi.editor.getModel(uri);
        if (!model) {
          model = monacoApi.editor.createModel(tsCode, 'typescript', uri);
        } else {
          model.setValue(tsCode);
        }

        const emitPromise = (async () => {
          const workerFactory = await getWorkerFactory();
          const client = await workerFactory(uri);
          return client.getEmitOutput(uri.toString());
        })();

        const timeoutPromise = new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
        });

        const output = await Promise.race([emitPromise, timeoutPromise]);
        if (!output || output.emitSkipped || !Array.isArray(output.outputFiles)) {
          return null;
        }
        const jsFile = output.outputFiles.find((f) => f.name.endsWith('.js'));
        return typeof jsFile?.text === 'string' ? jsFile.text : null;
      } catch {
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
  if (typeof monacoApi?.languages?.typescript?.getTypeScriptWorker !== 'function') return;
  registerExternalTsTranspiler(createMonacoTsWorkerTranspiler(monacoApi));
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
  monacoConfigured = true;
}

ensureLocalMonacoConfigured();
