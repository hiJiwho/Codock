import React, { useState } from 'react';
import Editor from '@monaco-editor/react';
import type { CodeLanguage } from '../types/project';

interface CodeEditorProps {
  tsCode: string;
  dartCode: string;
  uiJson: string;
  onChangeTs: (val: string) => void;
  onChangeDart: (val: string) => void;
  onChangeUiJson: (val: string) => void;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  tsCode,
  dartCode,
  uiJson,
  onChangeTs,
  onChangeDart,
  onChangeUiJson,
}) => {
  const [lang, setLang] = useState<CodeLanguage>('typescript');

  const value =
    lang === 'typescript'
      ? tsCode
      : lang === 'dart'
        ? dartCode ||
          '// 비워두면 Export 시 Craft.js UI 트리에서 dart_eval용 Flutter 코드를 자동 생성합니다.\n// 직접 커스텀 Dart 코드를 작성하려면 여기에 입력하세요.\n'
        : uiJson;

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
            main.dart (Flutter dart_eval)
          </button>
          <button
            type="button"
            className={`code-tab ${lang === 'json' ? 'active' : ''}`}
            onClick={() => setLang('json')}
          >
            ui.json (Craft.js IR)
          </button>
        </div>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          {lang === 'typescript'
            ? 'Bo-dock Web / Electron 공용 TypeScript'
            : lang === 'dart'
              ? 'Bo-dock 2nd-party Flutter (.flutter.BDM)'
              : 'Craft.js 직렬화 UI 트리'}
        </span>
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
