// A zip of files as they are, without compressing: images hardly shrink. And reading one again, also
// after someone has unpacked it and packed it anew, which compresses it.

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k += 1) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Numbers as the format writes them: [value, bytes] pairs, smallest byte first. */
function fields(...pairs) {
  const view = new DataView(new ArrayBuffer(pairs.reduce((sum, [, size]) => sum + size, 0)));
  let at = 0;
  for (const [value, size] of pairs) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return view.buffer;
}

const UTF8 = 0x800; // how the names are written
const SHORT = 0xffff; // the most the format can count,
const LONG = 0xffffffff; // and the furthest it can point

/** What can be wrong with a zip: code 'foreign', 'damaged', 'large' or 'unsupported'. */
export class ZipError extends Error {
  constructor(code, cause) {
    super(`This zip is ${code}.`, { cause });
    this.code = code;
  }
}

/** files: [{ name, blob }], or the same one after another from an async generator, so that only one at a time is in hand. */
export async function createZip(files, now = new Date()) {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [];
  const directory = [];
  let at = 0;
  let count = 0;
  for await (const { name, blob } of files) {
    const title = new TextEncoder().encode(name);
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const common = [[20, 2], [UTF8, 2], [0, 2], [time, 2], [date, 2], [crc, 4], [blob.size, 4], [blob.size, 4], [title.length, 2], [0, 2]];
    const head = fields([0x04034b50, 4], ...common);
    parts.push(head, title, blob);
    directory.push(fields([0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]), title);
    at += head.byteLength + title.length + blob.size;
    count += 1;
    if (at > LONG || count >= SHORT) throw new ZipError('large');
  }
  const length = directory.reduce((sum, { byteLength }) => sum + byteLength, 0);
  if (at + length > LONG) throw new ZipError('large');
  return new Blob([...parts, ...directory,
    fields([0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [length, 4], [at, 4], [0, 2])],
  { type: 'application/zip' });
}

const view = async (blob) => new DataView(await blob.arrayBuffer());

async function unpack(blob) {
  let stream;
  try {
    stream = new DecompressionStream('deflate-raw');
  } catch (error) { // Safari before 16.4
    throw new ZipError('unsupported', error);
  }
  return new Response(blob.stream().pipeThrough(stream)).arrayBuffer();
}

/**
 * Resolves to a Map from each name to { size, read() }. read() resolves to the bytes, and rejects if
 * they are not what was packed. Only the list of the files is read before that.
 */
export async function openZip(file) {
  const tail = await view(file.slice(-(22 + SHORT))); // a comment may follow the end of the list
  let end = tail.byteLength - 22;
  while (end >= 0 && !(tail.getUint32(end, true) === 0x06054b50 && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength)) end -= 1;
  if (end < 0) {
    const isZip = file.size >= 4 && (await view(file.slice(0, 4))).getUint32(0, true) === 0x04034b50;
    throw new ZipError(isZip ? 'damaged' : 'foreign'); // cut short, or never one
  }
  const count = tail.getUint16(end + 10, true);
  const length = tail.getUint32(end + 12, true);
  const from = tail.getUint32(end + 16, true);
  if (from + length > file.size) throw new ZipError('damaged');
  const list = await view(file.slice(from, from + length));
  const files = new Map();
  let at = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > length || list.getUint32(at, true) !== 0x02014b50) throw new ZipError('damaged');
    const [flags, method] = [list.getUint16(at + 8, true), list.getUint16(at + 10, true)];
    const [crc, packed, size] = [16, 20, 24].map((place) => list.getUint32(at + place, true));
    const [title, extra, comment] = [28, 30, 32].map((place) => list.getUint16(at + place, true));
    const head = list.getUint32(at + 42, true);
    if (at + 46 + title > length) throw new ZipError('damaged');
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, title));
    files.set(name, {
      size,
      async read() {
        if (flags & 1 || ![0, 8].includes(method)) throw new ZipError('unsupported'); // with a password, or packed in some rare way
        const start = head + 30 <= file.size && await view(file.slice(head, head + 30));
        if (!start || start.getUint32(0, true) !== 0x04034b50) throw new ZipError('damaged');
        const body = head + 30 + start.getUint16(26, true) + start.getUint16(28, true);
        const blob = file.slice(body, body + packed);
        let bytes;
        try {
          bytes = method ? await unpack(blob) : await blob.arrayBuffer();
        } catch (error) {
          throw error instanceof ZipError ? error : new ZipError('damaged', error);
        }
        if (bytes.byteLength !== size || crc32(new Uint8Array(bytes)) !== crc) throw new ZipError('damaged');
        return bytes;
      },
    });
    at += 46 + title + extra + comment;
  }
  return files;
}
