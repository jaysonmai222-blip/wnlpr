// Screenshots on their way in. A name or a declared type proves nothing, so the first bytes
// must match a format we accept and the browser must be able to draw it.

import { invalid } from './schema.js';

const LARGEST = 15 * 1024 * 1024;
const REFUSED = 'Only PNG, JPEG, WebP and GIF images can be added.';

function sniff(buffer) {
  const bytes = new Uint8Array(buffer, 0, Math.min(16, buffer.byteLength));
  const at = (from, text) => [...text].every((char, i) => bytes[from + i] === char.charCodeAt(0));
  if (at(0, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (at(0, '\xff\xd8\xff')) return 'image/jpeg';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
  return null;
}

// Bytes rather than the Blob: Safari has lost Blobs kept in IndexedDB.
export async function readPicture(file) {
  if (!(file instanceof Blob)) throw invalid('file', 'Choose an image file.');
  if (file.size > LARGEST) throw invalid('file', 'That image is larger than 15 MB.');
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw invalid('file', 'That file could not be read.');
  }
  const type = sniff(bytes);
  if (!type) throw invalid('file', REFUSED);
  try {
    const bitmap = await createImageBitmap(new Blob([bytes], { type }));
    const { width, height } = bitmap;
    bitmap.close();
    return { bytes, type, width, height };
  } catch {
    throw invalid('file', 'That image is damaged and cannot be opened.');
  }
}

const CHUNK = 3 * 8192; // a multiple of three, so the pieces join without padding

export function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const parts = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + CHUNK))));
  }
  return parts.join('');
}

export function fromBase64(text) {
  let raw;
  try {
    if (typeof text !== 'string') throw new TypeError();
    raw = atob(text);
  } catch {
    throw invalid('data', 'An image in that file is damaged.');
  }
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
