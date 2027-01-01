// Minimal, isomorphic ZIP reader (browser, Workers, Node 18+): reads the central directory and
// inflates entries with the platform's DecompressionStream. Enough for exports from other apps;
// no encryption, no ZIP64 (archives over 4 GB).

export interface ZipEntry {
  path: string;
  data: Uint8Array;
  /** modification time (ms), from the entry's DOS date and time (local time, two-second precision) */
  modified?: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

export async function readZip(bytes: Uint8Array): Promise<ZipEntry[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // the end-of-central-directory record sits in the last 22 + 65535 (comment) bytes
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP file (no central directory)');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const utf8 = new TextDecoder('utf-8');
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== SIG_CENTRAL) throw new Error('Corrupt ZIP central directory');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const dosTime = view.getUint16(p + 12, true);
    const dosDate = view.getUint16(p + 14, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const rawName = bytes.subarray(p + 46, p + 46 + nameLen);
    // bit 11 = UTF-8 names; many writers (Thymer's included) emit UTF-8 without setting it
    const path = flags & 0x800 ? utf8.decode(rawName) : decodeName(rawName);
    p += 46 + nameLen + extraLen + commentLen;
    if (path.endsWith('/')) continue; // directory
    if (flags & 0x1) throw new Error(`"${path}" is encrypted; export without a password`);
    if (view.getUint32(localOffset, true) !== SIG_LOCAL) throw new Error('Corrupt ZIP entry ' + path);
    // sizes in the local header may be zero (data descriptor), so only take the name/extra lengths from it
    const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const raw = bytes.subarray(start, start + compSize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error(`"${path}" uses an unsupported compression method (${method})`);
    out.push({ path, data, modified: dosDateTime(dosDate, dosTime) });
  }
  return out;
}

function dosDateTime(date: number, time: number): number | undefined {
  if (!date) return undefined;
  const t = new Date(1980 + (date >> 9), ((date >> 5) & 0xf) - 1, date & 0x1f, time >> 11, (time >> 5) & 0x3f, (time & 0x1f) * 2).getTime();
  return Number.isFinite(t) ? t : undefined;
}

function decodeName(raw: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return new TextDecoder('latin1').decode(raw);
  }
}

async function inflateRaw(raw: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
