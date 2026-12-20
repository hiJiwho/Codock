'use strict';

const {
  resolveSigningAndUpdateState,
  createElectronBuilderConfig,
  formatSigningStatusSummary,
} = require('./scripts/electron-signing-config.cjs');

const state = resolveSigningAndUpdateState(process.env);
if (process.env.CODOCK_SILENT_SIGNING_BANNER !== '1') {
  console.log(formatSigningStatusSummary(state));
}

module.exports = createElectronBuilderConfig(process.env);
