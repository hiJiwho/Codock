import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC = fs.readFileSync(path.join(ROOT, 'electron/exporters/electronExporter.ts'), 'utf8');

describe('electronExporter extractZipToDir compressionMethod guard', () => {
  it('validates entry.compressionMethod before opening readStream and writeStream', () => {
    const marker = 'if (entry.compressedSize === 0) {';
    const startIdx = SRC.indexOf(marker);
    assert.ok(startIdx > -1, 'compressedSize branch must exist');
    const slice = SRC.slice(startIdx, startIdx + 800);

    const checkIdx = slice.indexOf('entry.compressionMethod !== 0 && entry.compressionMethod !== 8');
    const readIdx = slice.indexOf('fs.createReadStream(zipFilePath');
    const writeIdx = slice.indexOf('fs.createWriteStream(dest)');

    assert.ok(checkIdx > -1, 'must reject unsupported compressionMethod explicitly');
    assert.ok(readIdx > -1 && writeIdx > -1, 'streams must still be created for supported methods');
    assert.ok(
      checkIdx < readIdx && checkIdx < writeIdx,
      'compressionMethod validation must execute before creating readStream or writeStream so no 0-byte dest file is left behind'
    );
  });
});
