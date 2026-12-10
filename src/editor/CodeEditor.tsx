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
  const [useFallback, setUseFallback] = useState(false);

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
            app.ts
          </button>
          <button
            type="button"
            className={`code-tab ${lang === 'dart' ? 'active' : ''}`}
            onClick={() => setLang('dart')}
          >
            main.dart {isCustomDart ? '(커스텀)' : '(자동)'}
          </button>
          <button
            type="button"
            className={`code-tab ${lang === 'json' ? 'active' : ''}`}
            onClick={() => setLang('json')}
          >
            ui.json
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {lang === 'dart' && isCustomDart && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChangeDart('')}
              title="Craft.js 자동 생성 Dart로 되돌리기"
            >
              <RotateCcw size={12} /> 자동 동기화
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setUseFallback((f) => !f)}
            title="오프라인 환경이거나 Monaco 로딩이 느릴 때 경량 에디터로 전환"
          >
            {useFallback ? 'Monaco' : '경량 모드'}
          </button>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {useFallback ? (
          <textarea
            value={value}
            onChange={(e) => handleChange(e.target.value)}
            spellCheck={false}
            style={{
              flex: 1,
              width: '100%',
              height: '100%',
              background: '#0A0D14',
              color: '#E2E8F0',
              border: 'none',
              padding: '14px',
              fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, monospace",
              fontSize: '13px',
              lineHeight: 1.55,
              resize: 'none',
              outline: 'none',
            }}
          />
        ) : (
          <Editor
            height="100%"
            theme="vs-dark"
            language={lang === 'typescript' ? 'typescript' : lang === 'dart' ? 'dart' : 'json'}
            value={value}
            onChange={handleChange}
            loading={
              <div style={{ padding: 20, color: '#94A3B8', fontSize: 12 }}>
                Monaco 에디터 로딩 중... (오프라인이면 우측 상단 '경량 모드'를 눌러 바로 편집할 수 있습니다)
              </div>
            }
            options={{
              fontSize: 13,
              minimap: { enabled: false },
              automaticLayout: true,
              tabSize: 2,
              scrollBeyondLastLine: false,
              wordWrap: 'on',
            }}
          />
        )}
      </div>
    </div>
  );
};
