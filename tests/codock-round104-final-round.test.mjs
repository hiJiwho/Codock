// Round 104 — Final round checks:
//   CDK-R104-01: GitHub Device Flow pre-flight CODOCK_GITHUB_CLIENT_ID validation (no awaiting_code flash)
//   CDK-R104-02: App #11+ 「학급 독서 기록·목표 트래커」 Blockly 12 → Web JS runtime check
//   CDK-R104-03: Mock sub-device integration (micro:bit / SPIKE Prime / Arduino) via DeviceBridge

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const Blockly = require(path.join(ROOT, 'node_modules/blockly'));
const { javascriptGenerator } = require(path.join(ROOT, 'node_modules/blockly/javascript'));
const github = require(path.join(ROOT, 'dist-electron/electron/githubUpload.js'));
const githubModel = require(path.join(ROOT, 'dist-electron/src/components/githubUploadModel.js'));
const bridgeModule = await import(
  pathToFileURL(path.join(ROOT, 'src/services/device/codock-device-bridge.mjs')).href
);

describe('CDK-R104-01: GitHub Device Flow pre-flight CODOCK_GITHUB_CLIENT_ID validation', () => {
  it('DEFAULT_GITHUB_CLIENT_ID remains empty and config error message mentions client_id in Korean copy', () => {
    assert.equal(github.DEFAULT_GITHUB_CLIENT_ID, '');
    const msg = githubModel.GITHUB_UPLOAD_ERROR_MESSAGES.config;
    assert.equal(typeof msg, 'string');
    assert.match(msg, /client_id/);
  });

  it('startDeviceFlow fails closed with config error BEFORE emitting awaiting_code', async () => {
    const phases = [];
    let fetchCalls = 0;
    const service = github.createGitHubUploadService({
      clientId: '   ',
      tokenVault: github.createTokenVault({ memoryOnly: true }),
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error('fetch must not be called when clientId is empty');
      },
      openExternal: async () => {},
      sendState: (snap) => {
        phases.push(snap.phase);
      },
    });

    const snap = await service.startDeviceFlow();
    assert.equal(fetchCalls, 0);
    assert.equal(snap.phase, 'error');
    assert.equal(snap.error?.code, 'config');
    assert.match(snap.error?.message ?? '', /client_id/);
    assert.ok(
      !phases.includes('awaiting_code'),
      `must not flash awaiting_code before validating clientId, got: ${JSON.stringify(phases)}`
    );
  });
});

describe('CDK-R104-02: App #11+ 학급 독서 기록·목표 트래커 (Blockly 12 JS E2E)', () => {
  it('generates and executes reading log progress, total pages, and goal check', () => {
    const workspace = new Blockly.Workspace();
    const json = {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'variables_set',
            fields: { VAR: { id: 'v_pages' } },
            inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 120 } } } },
            next: {
              block: {
                type: 'variables_set',
                fields: { VAR: { id: 'v_goal' } },
                inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 200 } } } },
                next: {
                  block: {
                    type: 'variables_set',
                    fields: { VAR: { id: 'v_pages' } },
                    inputs: {
                      VALUE: {
                        block: {
                          type: 'math_arithmetic',
                          fields: { OP: 'ADD' },
                          inputs: {
                            A: { block: { type: 'variables_get', fields: { VAR: { id: 'v_pages' } } } },
                            B: { block: { type: 'math_number', fields: { NUM: 80 } } },
                          },
                        },
                      },
                    },
                    next: {
                      block: {
                        type: 'variables_set',
                        fields: { VAR: { id: 'v_pct' } },
                        inputs: {
                          VALUE: {
                            block: {
                              type: 'math_arithmetic',
                              fields: { OP: 'MULTIPLY' },
                              inputs: {
                                A: {
                                  block: {
                                    type: 'math_arithmetic',
                                    fields: { OP: 'DIVIDE' },
                                    inputs: {
                                      A: { block: { type: 'variables_get', fields: { VAR: { id: 'v_pages' } } } },
                                      B: { block: { type: 'variables_get', fields: { VAR: { id: 'v_goal' } } } },
                                    },
                                  },
                                },
                                B: { block: { type: 'math_number', fields: { NUM: 100 } } },
                              },
                            },
                          },
                        },
                        next: {
                          block: {
                            type: 'controls_if',
                            inputs: {
                              IF0: {
                                block: {
                                  type: 'logic_compare',
                                  fields: { OP: 'GTE' },
                                  inputs: {
                                    A: { block: { type: 'variables_get', fields: { VAR: { id: 'v_pages' } } } },
                                    B: { block: { type: 'variables_get', fields: { VAR: { id: 'v_goal' } } } },
                                  },
                                },
                              },
                              DO0: {
                                block: {
                                  type: 'variables_set',
                                  fields: { VAR: { id: 'v_done' } },
                                  inputs: { VALUE: { block: { type: 'logic_boolean', fields: { BOOL: 'TRUE' } } } },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
      variables: [
        { name: 'pages', id: 'v_pages' },
        { name: 'goal', id: 'v_goal' },
        { name: 'pct', id: 'v_pct' },
        { name: 'done', id: 'v_done' },
      ],
    };

    Blockly.serialization.workspaces.load(json, workspace);
    const code = javascriptGenerator.workspaceToCode(workspace);
    workspace.dispose();

    assert.ok(code.includes('pages'), 'generated code should reference pages');
    const sandbox = {};
    vm.runInNewContext(`${code}\n__result = { pages, goal, pct, done };`, sandbox);
    assert.deepEqual(JSON.parse(JSON.stringify(sandbox.__result)), {
      pages: 200,
      goal: 200,
      pct: 100,
      done: true,
    });
  });
});

describe('CDK-R104-03: Mock sub-device integration (micro:bit / SPIKE Prime / Arduino)', () => {
  it('initializes mock firmware & transport for all 3 supported boards and exposes protocol surface', () => {
    assert.deepEqual(bridgeModule.BOARDS, ['microbit', 'spike-prime', 'arduino']);
    for (const board of bridgeModule.BOARDS) {
      const fw = bridgeModule.createFirmware(board);
      const handler = bridgeModule.createBoardHandler(board);
      assert.ok(fw, `firmware should be created for ${board}`);
      assert.equal(typeof handler, 'object', `board handler should be an object for ${board}`);
      const req = bridgeModule.createRequestEnvelope({
        id: `req-${board}-1`,
        board,
        method: 'ping',
        args: {},
        timeoutMs: 1000,
      });
      const encoded = bridgeModule.encodeRequest(req);
      assert.equal(typeof encoded, 'string');
      assert.ok(encoded.includes(`req-${board}-1`));
    }
    const bridge = new bridgeModule.DeviceBridge({
      rateLimit: { capacity: 100, refillPerSecond: 100 },
    });
    assert.ok(bridge, 'DeviceBridge instance should initialize cleanly');
  });
});
