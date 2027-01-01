// Screenshots on their way in. A name or a declared type proves nothing, so the first bytes
// must match a format we accept and the browser must be able to draw it.

import { invalid } from './schema.js';

// ---------- Still on their way ----------

// Images that a page wanted to show before their bytes had come from the account, the latest first.
// js/account/sync.js fetches these before the others, whichever tab it runs in.
const MOST = 500;
let wished = [];
let channel;

function open() {
  if (channel !== undefined) return channel;
  channel = globalThis.BroadcastChannel ? new BroadcastChannel('aevum-wished') : null;
  if (channel) channel.onmessage = ({ data }) => take(data);
  return channel;
}
function take(ids) {
  wished = [...new Set([...ids, ...wished])].slice(0, MOST);
}

export function wish(ids) {
  if (!ids.length) return;
  take(ids);
  open()?.postMessage(ids);
}
export function wishes() {
  open();
  return wished;
}

// ---------- On their way in ----------

/** The formats we accept, and how the names of such files end. */
export const ENDINGS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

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
