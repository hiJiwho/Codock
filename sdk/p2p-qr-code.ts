/**
 * Lightweight zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level L, Versions 1..40)
 * for Codock WebRTC P2P signaling codes.
 *
 * Pure ES2022 TypeScript — zero runtime dependencies, usable in both browser (SVG) and Node tests.
 */

export const P2P_QR_MAX_BYTES = 2953;
export const P2P_QR_RECOMMENDED_MAX_BYTES = 1600;

export interface QrMatrixResult {
  version: number;
  size: number;
  byteLength: number;
  denseWarning: boolean;
  modules: Uint8Array; // size * size, 1 = dark, 0 = light
}

// ECC Level L parameters per version 1..40: [totalCodewords, ecPerBlock, numBlocksGroup1, dataPerBlockG1, numBlocksGroup2, dataPerBlockG2]
const QR_L_TABLE: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [0, 0, 0, 0, 0, 0],
  [26, 7, 1, 19, 0, 0],
  [44, 10, 1, 34, 0, 0],
  [70, 15, 1, 55, 0, 0],
  [100, 20, 1, 80, 0, 0],
  [134, 26, 1, 108, 0, 0],
  [172, 18, 2, 68, 0, 0],
  [196, 20, 2, 78, 0, 0],
  [242, 24, 2, 97, 0, 0],
  [292, 30, 2, 116, 0, 0],
  [346, 18, 2, 68, 2, 69],
  [404, 20, 4, 81, 0, 0],
  [466, 24, 2, 92, 2, 93],
  [532, 26, 4, 107, 0, 0],
  [581, 30, 3, 115, 1, 116],
  [655, 22, 5, 87, 1, 88],
  [733, 24, 5, 98, 1, 99],
  [815, 28, 1, 107, 5, 108],
  [901, 30, 5, 120, 1, 121],
  [991, 28, 3, 113, 4, 114],
  [1085, 28, 3, 107, 5, 108],
  [1156, 28, 4, 116, 4, 117],
  [1258, 28, 2, 111, 7, 112],
  [1364, 30, 4, 121, 5, 122],
  [1474, 30, 6, 117, 4, 118],
  [1588, 26, 8, 106, 4, 107],
  [1706, 28, 10, 114, 2, 115],
  [1828, 30, 8, 122, 4, 123],
  [1921, 30, 3, 117, 10, 118],
  [2051, 30, 7, 116, 7, 117],
  [2185, 30, 5, 115, 10, 116],
  [2323, 30, 13, 115, 3, 116],
  [2465, 30, 17, 115, 0, 0],
  [2611, 30, 17, 115, 1, 116],
  [2761, 30, 13, 115, 6, 116],
  [2876, 30, 12, 121, 7, 122],
  [3034, 30, 6, 121, 14, 122],
  [3196, 30, 17, 122, 4, 123],
  [3362, 30, 4, 122, 18, 123],
  [3532, 30, 20, 117, 4, 118],
  [3706, 30, 19, 118, 6, 119],
];

function getAlignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = version === 32 ? 26 : Math.ceil((size - 13) / (numAlign * 2 - 2)) * 2;
  const pos: number[] = [6];
  for (let i = numAlign - 1; i >= 1; i -= 1) {
    pos.splice(1, 0, size - 7 - (numAlign - 1 - i) * step);
  }
  return pos;
}

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j += 1) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function bchFormatBits(mask: number): number {
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if ((rem >>> (i + 10)) & 1) {
      rem ^= 0x537 << i;
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 5; i >= 0; i -= 1) {
    if ((rem >>> (i + 12)) & 1) {
      rem ^= 0x1f25 << i;
    }
  }
  return (version << 12) | rem;
}

function selectVersion(byteLen: number): number {
  for (let v = 1; v <= 40; v += 1) {
    const [, , g1Count, g1Data, g2Count, g2Data] = QR_L_TABLE[v];
    const totalDataBytes = g1Count * g1Data + g2Count * g2Data;
    const countBits = v < 10 ? 8 : 16;
    const headerBits = 4 + countBits;
    const capacityBytes = Math.floor((totalDataBytes * 8 - headerBits) / 8);
    if (byteLen <= capacityBytes) {
      return v;
    }
  }
  return -1;
}

function buildCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const [, ecPerBlock, g1Count, g1Data, g2Count, g2Data] = QR_L_TABLE[version];
  const totalDataBytes = g1Count * g1Data + g2Count * g2Data;
  const countBits = version < 10 ? 8 : 16;

  const bitBuf: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bitBuf.push((val >>> i) & 1);
    }
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, countBits);
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i], 8);
  }
  const maxBits = totalDataBytes * 8;
  const terminatorLen = Math.min(4, maxBits - bitBuf.length);
  for (let i = 0; i < terminatorLen; i += 1) bitBuf.push(0);
  while (bitBuf.length % 8 !== 0) bitBuf.push(0);

  const dataStream = new Uint8Array(totalDataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bitBuf.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bitBuf[i + j];
    dataStream[byteIdx++] = b;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < totalDataBytes) {
    dataStream[byteIdx++] = padBytes[padIdx++ & 1];
  }

  const blocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < g1Count; i += 1) {
    const blk = dataStream.subarray(offset, offset + g1Data);
    offset += g1Data;
    blocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
  }
  for (let i = 0; i < g2Count; i += 1) {
    const blk = dataStream.subarray(offset, offset + g2Data);
    offset += g2Data;
    blocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
  }

  const totalCodewords = QR_L_TABLE[version][0];
  const result = new Uint8Array(totalCodewords);
  let out = 0;
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (let b = 0; b < blocks.length; b += 1) {
      if (i < blocks[b].length) result[out++] = blocks[b][i];
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (let b = 0; b < ecBlocks.length; b += 1) {
      result[out++] = ecBlocks[b][i];
    }
  }
  return result;
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

export function encodeP2pQrMatrix(text: string): QrMatrixResult | null {
  if (typeof text !== 'string' || text.length === 0) return null;
  // CDK-R54-03: reject lone UTF-16 surrogates instead of silently encoding U+FFFD
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text)) {
    return null;
  }
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > P2P_QR_MAX_BYTES) return null;
  const version = selectVersion(bytes.length);
  if (version < 1) return null;

  const size = version * 4 + 17;
  const modules = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    const idx = r * size + c;
    modules[idx] = dark ? 1 : 0;
    isFunc[idx] = 1;
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (onBorder || inCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  const alignPos = getAlignmentPositions(version);
  for (let i = 0; i < alignPos.length; i += 1) {
    for (let j = 0; j < alignPos.length; j += 1) {
      const cr = alignPos[i];
      const cc = alignPos[j];
      if ((i === 0 && j === 0) || (i === 0 && j === alignPos.length - 1) || (i === alignPos.length - 1 && j === 0)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(size - 8, 8, true);

  if (version >= 7) {
    const vBits = bchVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const bit = Boolean((vBits >>> i) & 1);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  const codewords = buildCodewords(bytes, version);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert += 1) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        const idx = r * size + c;
        if (isFunc[idx]) continue;
        let dark = 0;
        if (bitIdx < totalBits) {
          dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx += 1;
        }
        modules[idx] = dark;
      }
    }
  }

  const writeFormatInfo = (buf: Uint8Array, mask: number) => {
    const fBits = bchFormatBits(mask);
    const setF = (r: number, c: number, dark: boolean) => {
      buf[r * size + c] = dark ? 1 : 0;
    };
    for (let i = 0; i <= 5; i += 1) setF(8, i, Boolean((fBits >>> (14 - i)) & 1));
    setF(8, 7, Boolean((fBits >>> 8) & 1));
    setF(8, 8, Boolean((fBits >>> 7) & 1));
    setF(7, 8, Boolean((fBits >>> 6) & 1));
    for (let i = 9; i < 15; i += 1) setF(14 - i, 8, Boolean((fBits >>> (14 - i)) & 1));
    for (let i = 0; i < 8; i += 1) setF(8, size - 1 - i, Boolean((fBits >>> i) & 1));
    for (let i = 8; i < 15; i += 1) setF(size - 15 + i, 8, Boolean((fBits >>> i) & 1));
  };

  // CDK-R50-01: ISO/IEC 18004 penalty evaluation (N1..N4) across all 8 masks (0..7)
  const evaluateMaskPenalty = (buf: Uint8Array): number => {
    let penalty = 0;
    // N1: adjacent same-color runs >= 5 (rows & columns)
    for (let r = 0; r < size; r += 1) {
      let runColor = buf[r * size];
      let runLen = 1;
      for (let c = 1; c < size; c += 1) {
        const v = buf[r * size + c];
        if (v === runColor) {
          runLen += 1;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = v;
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c += 1) {
      let runColor = buf[c];
      let runLen = 1;
      for (let r = 1; r < size; r += 1) {
        const v = buf[r * size + c];
        if (v === runColor) {
          runLen += 1;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = v;
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    // N2: 2x2 same-color blocks
    for (let r = 0; r < size - 1; r += 1) {
      const rowOff = r * size;
      const nextOff = rowOff + size;
      for (let c = 0; c < size - 1; c += 1) {
        const v = buf[rowOff + c];
        if (v === buf[rowOff + c + 1] && v === buf[nextOff + c] && v === buf[nextOff + c + 1]) {
          penalty += 3;
        }
      }
    }
    // N3: finder-like 1:1:3:1:1 pattern with 4 light modules on either side
    const isFinderLike = (vals: number[]): boolean =>
      (vals[0] === 1 && vals[1] === 0 && vals[2] === 1 && vals[3] === 1 && vals[4] === 1 && vals[5] === 0 && vals[6] === 1 &&
        vals[7] === 0 && vals[8] === 0 && vals[9] === 0 && vals[10] === 0) ||
      (vals[0] === 0 && vals[1] === 0 && vals[2] === 0 && vals[3] === 0 && vals[4] === 1 && vals[5] === 0 && vals[6] === 1 &&
        vals[7] === 1 && vals[8] === 1 && vals[9] === 0 && vals[10] === 1);
    const win = new Array<number>(11);
    for (let r = 0; r < size; r += 1) {
      const rowOff = r * size;
      for (let c = 0; c <= size - 11; c += 1) {
        for (let k = 0; k < 11; k += 1) win[k] = buf[rowOff + c + k];
        if (isFinderLike(win)) penalty += 40;
      }
    }
    for (let c = 0; c < size; c += 1) {
      for (let r = 0; r <= size - 11; r += 1) {
        for (let k = 0; k < 11; k += 1) win[k] = buf[(r + k) * size + c];
        if (isFinderLike(win)) penalty += 40;
      }
    }
    // N4: dark module ratio deviation from 50%
    let darkCount = 0;
    for (let i = 0; i < buf.length; i += 1) darkCount += buf[i];
    const total = buf.length;
    const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
    penalty += k * 10;
    return penalty;
  };

  let chosenMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestModules: Uint8Array = modules;
  const scratch = new Uint8Array(size * size);
  for (let mask = 0; mask < 8; mask += 1) {
    scratch.set(modules);
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const idx = r * size + c;
        if (!isFunc[idx] && maskBit(mask, r, c)) {
          scratch[idx] ^= 1;
        }
      }
    }
    writeFormatInfo(scratch, mask);
    const penalty = evaluateMaskPenalty(scratch);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      chosenMask = mask;
      bestModules = scratch.slice();
    }
  }
  modules.set(bestModules);
  writeFormatInfo(modules, chosenMask);

  return {
    version,
    size,
    byteLength: bytes.length,
    denseWarning: bytes.length > P2P_QR_RECOMMENDED_MAX_BYTES,
    modules,
  };
}

export function renderP2pQrSvgPath(matrix: QrMatrixResult, quietZone = 4): {
  viewBox: string;
  pathD: string;
  totalSize: number;
} {
  // CDK-R50-01 / CDK-R51-02: validate matrix object, QR version size (21 + 4*(v-1)), and exact square length
  if (
    !matrix ||
    !Number.isInteger(matrix.size) ||
    matrix.size < 21 ||
    matrix.size > 177 ||
    (matrix.size - 21) % 4 !== 0 ||
    !(
      matrix.modules instanceof Uint8Array ||
      Array.isArray(matrix.modules) ||
      (ArrayBuffer.isView(matrix.modules) &&
        Object.prototype.toString.call(matrix.modules) === '[object Uint8Array]')
    ) ||
    matrix.modules.length !== matrix.size * matrix.size
  ) {
    throw new RangeError('Invalid QR matrix dimensions');
  }
  const { size, modules } = matrix;
  const safeQuietZone =
    typeof quietZone === 'number' && Number.isFinite(quietZone)
      ? Math.max(0, Math.min(32, Math.floor(quietZone)))
      : 4;
  const totalSize = size + safeQuietZone * 2;
  const parts: string[] = [];
  for (let r = 0; r < size; r += 1) {
    let c = 0;
    while (c < size) {
      if (modules[r * size + c] === 1) {
        const start = c;
        while (c < size && modules[r * size + c] === 1) c += 1;
        const runLen = c - start;
        parts.push(`M${start + safeQuietZone},${r + safeQuietZone}h${runLen}v1h-${runLen}z`);
      } else {
        c += 1;
      }
    }
  }
  return {
    viewBox: `0 0 ${totalSize} ${totalSize}`,
    pathD: parts.join(''),
    totalSize,
  };
}
