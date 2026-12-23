import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  ASSET_RECOMMENDED_TOTAL_BYTES,
  getAssetUsageSummary,
  resolveAssetSrc,
  synthesizeWavDataUri,
  validateAssetFile,
} = require('../dist-electron/sdk/asset-utils.js');

describe('sdk/asset-utils validation, decoding, and WAV synthesis edge cases', () => {
  it('rejects negative, NaN, and Infinity sizeBytes in validateAssetFile', () => {
    for (const badSize of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const res = validateAssetFile({
        name: 'icon.png',
        mimeType: 'image/png',
        sizeBytes: badSize,
      });
      assert.equal(res.ok, false);
      assert.match(res.error || '', /올바르지 않은 파일 크기/);
    }
  });

  it('uses actual dataUri bytes for existingAssets total warning even when sizeBytes is falsified to 0', () => {
    const bigPayload = Buffer.alloc(ASSET_RECOMMENDED_TOTAL_BYTES - 1024, 0x41).toString('base64');
    const existing = [
      {
        id: 'big-1',
        name: 'big.png',
        kind: 'image',
        mimeType: 'image/png',
        dataUri: `data:image/png;base64,${bigPayload}`,
        sizeBytes: 0,
        createdAt: 0,
      },
    ];
    const res = validateAssetFile({
      name: 'extra.png',
      mimeType: 'image/png',
      sizeBytes: 4096,
      existingAssets: existing,
    });
    assert.equal(res.ok, true);
    assert.ok(res.warning, 'should warn when actual existing asset bytes + new file exceed 2MB');
  });

  it('clamps negative/NaN sizeBytes in getAssetUsageSummary', () => {
    const summary = getAssetUsageSummary([
      {
        id: 'bad-size',
        name: 'empty.png',
        kind: 'image',
        mimeType: 'image/png',
        dataUri: '',
        sizeBytes: -999,
        createdAt: 0,
      },
    ]);
    assert.equal(summary.totalBytes, 0);
  });

  it('resolves percent-encoded Korean asset filenames and trimmed asset: refs in resolveAssetSrc', () => {
    const assets = [
      {
        id: 'chalk-1',
        name: '칠판 배경.png',
        kind: 'background',
        mimeType: 'image/png',
        dataUri: 'data:image/png;base64,AAAA',
        sizeBytes: 3,
        createdAt: 0,
      },
    ];
    const encoded = `./assets/${encodeURIComponent('칠판 배경.png')}`;
    assert.equal(resolveAssetSrc(encoded, assets), 'data:image/png;base64,AAAA');
    assert.equal(resolveAssetSrc('  asset:chalk-1  ', assets), 'data:image/png;base64,AAAA');
    assert.equal(resolveAssetSrc('./assets/%E0%A4%A.png', assets), './assets/%E0%A4%A.png');
  });

  it('guards NaN/non-positive sampleRate, durationSec, and freq in synthesizeWavDataUri', () => {
    const uri = synthesizeWavDataUri(
      [{ freq: Number.NaN, durationSec: Number.NaN, gain: Number.NaN }],
      Number.NaN,
    );
    assert.ok(uri.startsWith('data:audio/wav;base64,'));
    const raw = Buffer.from(uri.slice('data:audio/wav;base64,'.length), 'base64');
    assert.equal(raw.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(raw.subarray(8, 12).toString('ascii'), 'WAVE');
    assert.ok(raw.length > 44);
  });
});
