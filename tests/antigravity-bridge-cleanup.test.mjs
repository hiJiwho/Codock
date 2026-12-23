import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { AntigravityCliBridge } = require('../dist-electron/electron/cli/antigravityBridge.js');

describe('AntigravityCliBridge stdin EPIPE safety & kill/killAll listener cleanup', () => {
  it('suppresses duplicate [세션 종료:] emission after user kill()', async () => {
    const bridge = new AntigravityCliBridge();
    const events = [];
    bridge.setOutputHandler((ev) => events.push(ev));

    const { sessionId } = bridge.startSession(process.execPath, ['-e', 'setTimeout(() => {}, 10000);'], process.cwd());
    await new Promise((r) => setTimeout(r, 40));
    bridge.kill(sessionId);
    await new Promise((r) => setTimeout(r, 80));

    const userKilledMsgs = events.filter((e) => e.data.includes('[사용자가 세션을 종료했습니다]'));
    const exitMsgs = events.filter((e) => e.data.includes('[세션 종료:'));
    assert.equal(userKilledMsgs.length, 1);
    assert.equal(exitMsgs.length, 0, 'killed session must not emit a duplicate exit message');
  });

  it('prevents unhandled stdin EPIPE crashes and cleans up sessions on killAll()', async () => {
    const bridge = new AntigravityCliBridge();
    const events = [];
    bridge.setOutputHandler((ev) => events.push(ev));

    const { sessionId } = bridge.startSession(process.execPath, ['-e', 'process.exit(0);'], process.cwd());
    // Send input immediately while process is exiting; must not throw or emit uncaught EPIPE
    bridge.sendInput(sessionId, 'hello');
    await new Promise((r) => setTimeout(r, 80));

    const s2 = bridge.startSession(process.execPath, ['-e', 'setTimeout(() => {}, 10000);'], process.cwd());
    bridge.killAll();
    await new Promise((r) => setTimeout(r, 60));

    const s2ExitMsgs = events.filter(
      (e) => e.sessionId === s2.sessionId && e.data.includes('[세션 종료:')
    );
    assert.equal(s2ExitMsgs.length, 0, 'killAll() must detach listeners before exit fires');
  });
});
