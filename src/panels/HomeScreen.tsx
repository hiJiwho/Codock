import React, { useState } from 'react';
import {
  ArrowRight,
  Blocks,
  Code2,
  FolderOpen,
  Globe,
  Layers,
  Monitor,
  Plus,
} from 'lucide-react';
import type { CodingPreference, ProjectKind } from '../types/project';

interface HomeScreenProps {
  onCreateProject: (opts: {
    name: string;
    id: string;
    kind: ProjectKind;
    coding: CodingPreference;
  }) => void;
  onOpenFolder: () => void;
}

const TARGET_CARDS: Array<{
  kind: ProjectKind;
  title: string;
  badge: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    kind: 'electron-app',
    title: '그냥 앱 (독립 데스크톱 앱)',
    badge: 'Windows / macOS / Linux',
    desc: 'Electron 기반으로 윈도우 ZIP, 맥, 리눅스 실행 앱을 바로 만듭니다.',
    icon: <Monitor size={22} color="#10B981" />,
  },
  {
    kind: 'bodock-flutter',
    title: 'Bo-dock 플러터 모듈',
    badge: '*.flutter.BDM · tier: second',
    desc: 'Craft.js UI를 dart_eval / flutter_eval 네이티브 모듈로 변환합니다.',
    icon: <Layers size={22} color="#3B82F6" />,
  },
  {
    kind: 'bodock-web',
    title: 'Bo-dock 웹 모듈',
    badge: '*.web.BDM · tier: third',
    desc: 'Bo-dock WebView 호스트와 대시보드 위젯에서 바로 실행되는 웹 모듈입니다.',
    icon: <Globe size={22} color="#22D3EE" />,
  },
];

export const HomeScreen: React.FC<HomeScreenProps> = ({ onCreateProject, onOpenFolder }) => {
  const [selectedKind, setSelectedKind] = useState<ProjectKind>('electron-app');
  const [coding, setCoding] = useState<CodingPreference>('blocks');
  const [name, setName] = useState('새 학급 앱');

  const safeId =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'codock-app';

  const handleStart = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateProject({
      name: name.trim() || '새 Codock 앱',
      id: safeId,
      kind: selectedKind,
      coding,
    });
  };

  return (
    <div
      style={{
        height: '100vh',
        width: '100vw',
        background:
          'radial-gradient(circle at 18% 12%, rgba(59,130,246,0.16), transparent 45%), radial-gradient(circle at 82% 85%, rgba(34,211,238,0.12), transparent 40%), #080B12',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        overflowY: 'auto',
      }}
    >
      <form
        onSubmit={handleStart}
        style={{
          width: '100%',
          maxWidth: 880,
          background: '#0E131F',
          border: '1px solid #1E293B',
          borderRadius: 18,
          padding: 32,
          display: 'flex',
          flexDirection: 'column',
          gap: 24,
          boxShadow: '0 28px 80px rgba(0,0,0,0.55)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="brand-badge" style={{ fontSize: 13, padding: '3px 9px' }}>
                CODOCK
              </span>
              <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' }}>
                Codock Studio
              </h1>
            </div>
            <p style={{ color: 'var(--text-secondary)', marginTop: 6, fontSize: 13.5 }}>
              프로젝트 종류를 고르고 <strong>UI 설계 → 블록 또는 TypeScript 코딩 → 팝업 실행</strong>까지 한 번에 끝내세요.
            </p>
          </div>
          <button type="button" className="btn" onClick={onOpenFolder}>
            <FolderOpen size={15} /> 기존 폴더 열기
          </button>
        </div>

        {/* Step 1: Project Target */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="panel-heading">1. 새로 만들기 — 어떤 앱을 만들까요?</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
            {TARGET_CARDS.map((card) => {
              const active = selectedKind === card.kind;
              return (
                <button
                  key={card.kind}
                  type="button"
                  onClick={() => setSelectedKind(card.kind)}
                  style={{
                    textAlign: 'left',
                    padding: 16,
                    borderRadius: 12,
                    background: active ? 'rgba(59,130,246,0.14)' : '#151C2C',
                    border: active ? '2px solid #3B82F6' : '1px solid #1E293B',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    transition: 'all 0.15s',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    {card.icon}
                    <span
                      style={{
                        fontSize: 10.5,
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: '#080B12',
                        color: 'var(--cyan)',
                        fontWeight: 700,
                      }}
                    >
                      {card.badge}
                    </span>
                  </div>
                  <div style={{ fontSize: 14.5, fontWeight: 700, color: '#F8FAFC' }}>{card.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                    {card.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Name + Coding Mode */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <div className="field-group">
            <span className="panel-heading">2. 프로젝트 이름</span>
            <input
              type="text"
              className="field-input"
              style={{ padding: '10px 12px', fontSize: 14, marginTop: 4 }}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 학급 알림장"
            />
          </div>

          <div className="field-group">
            <span className="panel-heading">3. UI 설계 후 코딩 방식 (언제든 전환 가능)</span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className={`btn ${coding === 'blocks' ? 'btn-primary' : ''}`}
                style={{ padding: '10px 12px' }}
                onClick={() => setCoding('blocks')}
              >
                <Blocks size={15} /> 블록 코딩 (SDK)
              </button>
              <button
                type="button"
                className={`btn ${coding === 'typescript' ? 'btn-primary' : ''}`}
                style={{ padding: '10px 12px' }}
                onClick={() => setCoding('typescript')}
              >
                <Code2 size={15} /> TypeScript 코딩
              </button>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 4 }}>
          <button
            type="submit"
            className="btn btn-primary"
            style={{ padding: '11px 22px', fontSize: 14, borderRadius: 10 }}
          >
            <Plus size={16} /> UI 설계 시작하기 <ArrowRight size={15} />
          </button>
        </div>
      </form>
    </div>
  );
};
