import type { PreviewScenarioId } from '../../sdk/preview-scenarios';

export interface PreviewCommittedDoc {
  scenario: PreviewScenarioId;
  docVersion: number;
  html: string;
}

export interface PreviewRuntimeState {
  requestedScenario: PreviewScenarioId;
  stopped: boolean;
  paused: boolean;
  restartCount: number;
  committed: PreviewCommittedDoc | null;
}

export interface IframeMountProps {
  shouldMount: boolean;
  key: string | null;
  srcDoc: string;
}

export function createInitialPreviewState(
  initialScenario: PreviewScenarioId = 'meal-ok'
): PreviewRuntimeState {
  return {
    requestedScenario: initialScenario,
    stopped: false,
    paused: false,
    restartCount: 0,
    committed: null,
  };
}

export function requestScenarioSwitch(
  state: PreviewRuntimeState,
  nextScenario: PreviewScenarioId
): PreviewRuntimeState {
  return {
    ...state,
    requestedScenario: nextScenario,
    stopped: false,
    paused: false,
    committed: null,
  };
}

export function requestRestart(state: PreviewRuntimeState): PreviewRuntimeState {
  return {
    ...state,
    stopped: false,
    paused: false,
    restartCount: state.restartCount + 1,
    committed: null,
  };
}

export function requestStop(state: PreviewRuntimeState): PreviewRuntimeState {
  return {
    ...state,
    stopped: true,
    paused: false,
    committed: null,
  };
}

export function setPreviewPaused(
  state: PreviewRuntimeState,
  paused: boolean
): PreviewRuntimeState {
  if (state.stopped) return state;
  return {
    ...state,
    paused,
  };
}

export function commitCompiledPreview(
  state: PreviewRuntimeState,
  payload: PreviewCommittedDoc,
  activeDocVersion: number
): PreviewRuntimeState {
  if (state.stopped) return state;
  if (payload.docVersion !== activeDocVersion) return state;
  if (payload.scenario !== state.requestedScenario) return state;
  if (!payload.html) return state;
  return {
    ...state,
    paused: false,
    committed: {
      scenario: payload.scenario,
      docVersion: payload.docVersion,
      html: payload.html,
    },
  };
}

export function getIframeMountProps(state: PreviewRuntimeState): IframeMountProps {
  const doc = state.committed;
  if (
    state.stopped ||
    !doc ||
    doc.scenario !== state.requestedScenario ||
    !doc.html
  ) {
    return {
      shouldMount: false,
      key: null,
      srcDoc: '',
    };
  }
  return {
    shouldMount: true,
    key: `${doc.scenario}:${doc.docVersion}:${state.restartCount}`,
    srcDoc: doc.html,
  };
}
