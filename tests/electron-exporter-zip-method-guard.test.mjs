import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC = fs.readFileSync(path.join(ROOT, 'electron/exporters/electronExporter.ts'), 'utf8');

describe('electronExporter extractZipToDir compressionMethod guard', () => {
  it('validates entry.compressionMethod before opening readStream and the O_NOFOLLOW destination descriptor (CDK-R69-01)', () => {
    const guard = 'if (entry.compressedSize !== 0 && entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {';
    const checkIdx = SRC.indexOf(guard);
    const readIdx = SRC.indexOf('fs.createReadStream(zipFilePath', checkIdx);
    const writeIdx = SRC.indexOf("fs.createWriteStream('', { fd: destFd, autoClose: true })", checkIdx);
    assert.ok(checkIdx > -1, 'must reject unsupported compressionMethod explicitly');
    assert.ok(readIdx > -1 && writeIdx > -1, 'streams must still be created for supported methods');
    assert.ok(
      checkIdx < readIdx && checkIdx < writeIdx,
      'compressionMethod validation must execute before creating readStream or writeStream so no 0-byte dest file is left behind'
    );

    // CDK-R69-01: destination is opened once with O_NOFOLLOW + fstatSync verification, never by path write.
    const openIdx = SRC.indexOf('fs.constants.O_NOFOLLOW', checkIdx);
    assert.ok(openIdx > -1 && openIdx < readIdx, 'destination open must use O_NOFOLLOW before streaming');
    assert.match(SRC, /fs\.fstatSync\(destFd\)/);
    assert.match(SRC, /!destFstat\.isFile\(\) \|\| destFstat\.nlink !== 1/);
    assert.ok(SRC.indexOf('fs.createWriteStream(dest)') === -1, 'path-based createWriteStream(dest) must be gone');
    assert.ok(SRC.indexOf('fs.promises.writeFile(dest') === -1, 'path-based writeFile(dest) must be gone');
  });
});
