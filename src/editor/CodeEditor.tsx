import React, { useMemo, useState } from 'react';
import Editor from '@monaco-editor/react';
import { RotateCcw } from 'lucide-react';
import { buildLiveFlutterDartPreview } from '../utils/liveTranspiler';
import type { CodeLanguage } from '../types/project';

interface CodeEditorProps {
  projectName: string;
  tsCode: string;
  dartCode: string;
  uiJson: string;
  onChangeTs: (val: string) => void;
  onChangeDart: (val: string) => void;
  onChangeUiJson: (val: string) => void;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  projectName,
  tsCode,
  dartCode,
  uiJson,
  onChangeTs,
  onChangeDart,
  onChangeUiJson,
}) => {
  const [lang, setLang] = useState<CodeLanguage>('typescript');

  const autoDart = useMemo(
    () => buildLiveFlutterDartPreview(projectName, uiJson),
    [projectName, uiJson]
  );

  const isCustomDart = dartCode.trim().length > 0;
  const value =
    lang === 'typescript' ? tsCode : lang === 'dart' ? (isCustomDart ? dartCode : autoDart) : uiJson;

  const handleChange = (val: string | undefined) => {
    const next = val ?? '';
    if (lang === 'typescript') onChangeTs(next);
    else if (lang === 'dart') onChangeDart(next);
    else onChangeUiJson(next);
  };

  return (
    <div className="code-pane">
      <div className="code-tabs">
        <div className="code-tab-group">
          <button
            type="button"
            className={`code-tab ${lang === 'typescript' ? 'active' : ''}`}
            onClick={() => setLang('typescript')}
          >
            app.ts (Codock TS)
          </button>
          <button
            type="button"
            className={`code-tab ${lang === 'dart' ? 'active' : ''}`}
            onClick={() => setLang('dart')}
          >
            main.dart {isCustomDart ? '(커스텀)' : '(자동 생성)'}
          </button>
          <button
            type="button"
            className={`code-tab ${lang === 'json' ? 'active' : ''}`}
            onClick={() => setLang('json')}
          >
            ui.json (Craft.js IR)
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {lang === 'dart' && isCustomDart && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChangeDart('')}
              title="Craft.js 자동 생성 Dart로 되돌리기"
            >
              <RotateCcw size={12} /> 자동 동기화 복구
            </button>
          )}
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {lang === 'typescript'
              ? 'Bo-dock Web / Electron 공용 TypeScript'
              : lang === 'dart'
                ? 'Bo-dock 2nd-party Flutter (.flutter.BDM)'
                : 'Craft.js 직렬화 UI 트리'}
          </span>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0 }}>
        <Editor
          height="100%"
          theme="vs-dark"
          language={lang === 'typescript' ? 'typescript' : lang === 'dart' ? 'dart' : 'json'}
          value={value}
          onChange={handleChange}
          options={{
            fontSize: 13,
            minimap: { enabled: false },
            automaticLayout: true,
            tabSize: 2,
            scrollBeyondLastLine: false,
            wordWrap: 'on',
          }}
        />
      </div>
    </div>
  );
};
