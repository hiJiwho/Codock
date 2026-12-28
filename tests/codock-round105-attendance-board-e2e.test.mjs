// Round 105 — App #12 「학급 출석·지각·조퇴 체크보드」 E2E
//
// Builds a real Blockly 12 workspace covering:
//   - Roster counters (total, present, late, early, absent)
//   - State transition tallying (present/late/early status update via list + conditionals)
//   - Attendance rate % computation with zero-division guard
//   - Threshold alert flag (rate < 90% -> needsFollowUp)
//   - Web JS codegen + vm execution verification

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const Blockly = require(path.join(ROOT, 'node_modules/blockly'));
const { javascriptGenerator } = require(path.join(ROOT, 'node_modules/blockly/javascript'));

function buildAttendanceWorkspace(initialStatuses) {
  const workspace = new Blockly.Workspace();
  const listItems = {};
  initialStatuses.forEach((s, i) => {
    listItems[`ADD${i}`] = { block: { type: 'text', fields: { TEXT: s } } };
  });

  const json = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'variables_set',
          fields: { VAR: { id: 'v_roster' } },
          inputs: {
            VALUE: {
              block: {
                type: 'lists_create_with',
                extraState: { itemCount: initialStatuses.length },
                inputs: listItems,
              },
            },
          },
          next: {
            block: {
              type: 'variables_set',
              fields: { VAR: { id: 'v_present' } },
              inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 0 } } } },
              next: {
                block: {
                  type: 'variables_set',
                  fields: { VAR: { id: 'v_late' } },
                  inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 0 } } } },
                  next: {
                    block: {
                      type: 'variables_set',
                      fields: { VAR: { id: 'v_early' } },
                      inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 0 } } } },
                      next: {
                        block: {
                          type: 'variables_set',
                          fields: { VAR: { id: 'v_absent' } },
                          inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 0 } } } },
                          next: {
                            block: {
                              type: 'controls_forEach',
                              fields: { VAR: { id: 'v_status' } },
                              inputs: {
                                LIST: { block: { type: 'variables_get', fields: { VAR: { id: 'v_roster' } } } },
                                DO: {
                                  block: {
                                    type: 'controls_if',
                                    extraState: { elseIfCount: 2, hasElse: true },
                                    inputs: {
                                      IF0: {
                                        block: {
                                          type: 'logic_compare',
                                          fields: { OP: 'EQ' },
                                          inputs: {
                                            A: { block: { type: 'variables_get', fields: { VAR: { id: 'v_status' } } } },
                                            B: { block: { type: 'text', fields: { TEXT: 'present' } } },
                                          },
                                        },
                                      },
                                      DO0: {
                                        block: {
                                          type: 'math_change',
                                          fields: { VAR: { id: 'v_present' } },
                                          inputs: { DELTA: { block: { type: 'math_number', fields: { NUM: 1 } } } },
                                        },
                                      },
                                      IF1: {
                                        block: {
                                          type: 'logic_compare',
                                          fields: { OP: 'EQ' },
                                          inputs: {
                                            A: { block: { type: 'variables_get', fields: { VAR: { id: 'v_status' } } } },
                                            B: { block: { type: 'text', fields: { TEXT: 'late' } } },
                                          },
                                        },
                                      },
                                      DO1: {
                                        block: {
                                          type: 'math_change',
                                          fields: { VAR: { id: 'v_late' } },
                                          inputs: { DELTA: { block: { type: 'math_number', fields: { NUM: 1 } } } },
                                        },
                                      },
                                      IF2: {
                                        block: {
                                          type: 'logic_compare',
                                          fields: { OP: 'EQ' },
                                          inputs: {
                                            A: { block: { type: 'variables_get', fields: { VAR: { id: 'v_status' } } } },
                                            B: { block: { type: 'text', fields: { TEXT: 'early' } } },
                                          },
                                        },
                                      },
                                      DO2: {
                                        block: {
                                          type: 'math_change',
                                          fields: { VAR: { id: 'v_early' } },
                                          inputs: { DELTA: { block: { type: 'math_number', fields: { NUM: 1 } } } },
                                        },
                                      },
                                      ELSE: {
                                        block: {
                                          type: 'math_change',
                                          fields: { VAR: { id: 'v_absent' } },
                                          inputs: { DELTA: { block: { type: 'math_number', fields: { NUM: 1 } } } },
                                        },
                                      },
                                    },
                                  },
                                },
                              },
                              next: {
                                block: {
                                  type: 'variables_set',
                                  fields: { VAR: { id: 'v_total' } },
                                  inputs: {
                                    VALUE: {
                                      block: {
                                        type: 'lists_length',
                                        inputs: {
                                          VALUE: { block: { type: 'variables_get', fields: { VAR: { id: 'v_roster' } } } },
                                        },
                                      },
                                    },
                                  },
                                  next: {
                                    block: {
                                      type: 'variables_set',
                                      fields: { VAR: { id: 'v_rate' } },
                                      inputs: {
                                        VALUE: { block: { type: 'math_number', fields: { NUM: 0 } } },
                                      },
                                      next: {
                                        block: {
                                          type: 'controls_if',
                                          inputs: {
                                            IF0: {
                                              block: {
                                                type: 'logic_compare',
                                                fields: { OP: 'GT' },
                                                inputs: {
                                                  A: { block: { type: 'variables_get', fields: { VAR: { id: 'v_total' } } } },
                                                  B: { block: { type: 'math_number', fields: { NUM: 0 } } },
                                                },
                                              },
                                            },
                                            DO0: {
                                              block: {
                                                type: 'variables_set',
                                                fields: { VAR: { id: 'v_rate' } },
                                                inputs: {
                                                  VALUE: {
                                                    block: {
                                                      type: 'math_round',
                                                      fields: { OP: 'ROUND' },
                                                      inputs: {
                                                        NUM: {
                                                          block: {
                                                            type: 'math_arithmetic',
                                                            fields: { OP: 'MULTIPLY' },
                                                            inputs: {
                                                              A: {
                                                                block: {
                                                                  type: 'math_arithmetic',
                                                                  fields: { OP: 'DIVIDE' },
                                                                  inputs: {
                                                                    A: {
                                                                      block: {
                                                                        type: 'math_arithmetic',
                                                                        fields: { OP: 'ADD' },
                                                                        inputs: {
                                                                          A: { block: { type: 'variables_get', fields: { VAR: { id: 'v_present' } } } },
                                                                          B: { block: { type: 'variables_get', fields: { VAR: { id: 'v_early' } } } },
                                                                        },
                                                                      },
                                                                    },
                                                                    B: { block: { type: 'variables_get', fields: { VAR: { id: 'v_total' } } } },
                                                                  },
                                                                },
                                                              },
                                                              B: { block: { type: 'math_number', fields: { NUM: 100 } } },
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
                                          next: {
                                            block: {
                                              type: 'variables_set',
                                              fields: { VAR: { id: 'v_followup' } },
                                              inputs: {
                                                VALUE: {
                                                  block: {
                                                    type: 'logic_compare',
                                                    fields: { OP: 'LT' },
                                                    inputs: {
                                                      A: { block: { type: 'variables_get', fields: { VAR: { id: 'v_rate' } } } },
                                                      B: { block: { type: 'math_number', fields: { NUM: 90 } } },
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
      { name: 'roster', id: 'v_roster' },
      { name: 'status', id: 'v_status' },
      { name: 'present', id: 'v_present' },
      { name: 'late', id: 'v_late' },
      { name: 'early', id: 'v_early' },
      { name: 'absent', id: 'v_absent' },
      { name: 'total', id: 'v_total' },
      { name: 'rate', id: 'v_rate' },
      { name: 'followup', id: 'v_followup' },
    ],
  };

  Blockly.serialization.workspaces.load(json, workspace);
  const code = javascriptGenerator.workspaceToCode(workspace);
  workspace.dispose();
  return code;
}

describe('CDK-R105-01: App #12 학급 출석·지각·조퇴 체크보드 (Blockly 12 E2E)', () => {
  it('tallies present/late/early/absent counts, computes rounded attendance rate, and sets followup flag', () => {
    const code = buildAttendanceWorkspace([
      'present',
      'present',
      'present',
      'present',
      'present',
      'present',
      'present',
      'early',
      'late',
      'absent',
    ]);
    const sandbox = {};
    vm.runInNewContext(
      `${code}\n__result = { present, late, early, absent, total, rate, followup };`,
      sandbox
    );
    assert.deepEqual(JSON.parse(JSON.stringify(sandbox.__result)), {
      present: 7,
      late: 1,
      early: 1,
      absent: 1,
      total: 10,
      rate: 80,
      followup: true,
    });
  });

  it('clears followup flag when attendance rate >= 90%', () => {
    const code = buildAttendanceWorkspace([
      'present',
      'present',
      'present',
      'present',
      'present',
      'present',
      'present',
      'present',
      'present',
      'late',
    ]);
    const sandbox = {};
    vm.runInNewContext(
      `${code}\n__result = { present, late, early, absent, total, rate, followup };`,
      sandbox
    );
    assert.deepEqual(JSON.parse(JSON.stringify(sandbox.__result)), {
      present: 9,
      late: 1,
      early: 0,
      absent: 0,
      total: 10,
      rate: 90,
      followup: false,
    });
  });

  it('guards against zero-length roster without NaN', () => {
    const code = buildAttendanceWorkspace([]);
    const sandbox = {};
    vm.runInNewContext(
      `${code}\n__result = { total, rate, followup };`,
      sandbox
    );
    assert.deepEqual(JSON.parse(JSON.stringify(sandbox.__result)), {
      total: 0,
      rate: 0,
      followup: true,
    });
  });
});
