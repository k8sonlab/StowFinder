// NFC stickers for storage boxes.
// A sticker holds a link such as https://inventory.example/#/items?addBox=S01-B03. Tapping it with any phone opens the app
// with that box selected; inside the app, Chrome on Android can also read and write stickers through Web NFC.

export const nfcSupported = () => typeof globalThis !== 'undefined' && 'NDEFReader' in globalThis;

// The link to write on a box's sticker
export function boxStickerUrl(storageId, base = globalThis.location) {
  return `${base.origin}${base.pathname}#/items?addBox=${encodeURIComponent(storageId)}`;
}

// The storage ID on a sticker: either one of our links or plain text such as "S01-B03"
export function boxRefFromText(text) {
  const value = String(text ?? '').trim();
  const match = value.match(/[?&]addBox=([^&#\s]+)/i);
  if (match) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  return /^https?:\/\//i.test(value) ? '' : value;
}

export function findBox(boxes, ref) {
  const wanted = String(ref ?? '').trim().toLowerCase();
  return wanted ? boxes.find((box) => String(box.storage_id).toLowerCase() === wanted) ?? null : null;
}

const decodeRecord = (record) => new TextDecoder(record.encoding || 'utf-8').decode(record.data);

// Waits for a sticker and resolves with the text of its first readable record. Aborting rejects with an AbortError.
export function readTag(signal) {
  return new Promise((resolve, reject) => {
    const reader = new globalThis.NDEFReader();
    reader.onreadingerror = () => reject(new Error('That sticker could not be read.'));
    reader.onreading = ({ message }) => {
      const record = message.records.find((candidate) => ['url', 'text'].includes(candidate.recordType));
      if (record) resolve(decodeRecord(record));
      else reject(new Error('That sticker has no box on it.'));
    };
    signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')));
    reader.scan({ signal }).catch(reject);
  });
}

export async function writeTag(url, signal) {
  await new globalThis.NDEFReader().write({ records: [{ recordType: 'url', data: url }] }, { signal });
}
