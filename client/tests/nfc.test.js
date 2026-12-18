import { afterEach, describe, expect, it, vi } from 'vitest';
import { boxRefFromText, boxStickerUrl, findBox, nfcSupported, readTag, writeTag } from '../src/composables/useNfc.js';

const BOXES = [{ id: 'b1', storage_id: 'S01-B03' }];

afterEach(() => vi.unstubAllGlobals());

describe('sticker links', () => {
  it('builds a link that opens the app with the box selected', () => {
    expect(boxStickerUrl('S01-B03', { origin: 'https://inv.example', pathname: '/' })).toBe('https://inv.example/#/items?addBox=S01-B03');
  });

  it('reads the box from our link, plain text or a foreign link', () => {
    expect(boxRefFromText('https://inv.example/#/items?addBox=S01-B03')).toBe('S01-B03');
    expect(boxRefFromText('https://inv.example/#/items?x=1&addBox=S1%2FB2')).toBe('S1/B2');
    expect(boxRefFromText('https://inv.example/#/items?addBox=%E0%A4%A')).toBe('%E0%A4%A');
    expect(boxRefFromText('  S01-B03 ')).toBe('S01-B03');
    expect(boxRefFromText('https://elsewhere.example/')).toBe('');
    expect(boxRefFromText(null)).toBe('');
  });

  it('finds boxes ignoring case', () => {
    expect(findBox(BOXES, 's01-b03')).toBe(BOXES[0]);
    expect(findBox(BOXES, 'S09-B01')).toBeNull();
    expect(findBox(BOXES, '')).toBeNull();
  });
});

describe('Web NFC', () => {
  it('reports whether the browser supports it', () => {
    expect(nfcSupported()).toBe(false);
    vi.stubGlobal('NDEFReader', class {});
    expect(nfcSupported()).toBe(true);
  });

  const stubReader = (behaviour) => {
    const instances = [];
    vi.stubGlobal('NDEFReader', class {
      constructor() { instances.push(this); }
      scan() { return behaviour.scan?.(this) ?? Promise.resolve(); }
      write(...args) { behaviour.written = args; return Promise.resolve(); }
    });
    return instances;
  };
  const text = (value) => ({ recordType: 'text', encoding: 'utf-8', data: new TextEncoder().encode(value) });

  it('resolves with the text of the first readable record', async () => {
    const instances = stubReader({});
    const pending = readTag();
    instances[0].onreading({ message: { records: [{ recordType: 'mime', data: new Uint8Array() }, text('S01-B03')] } });
    await expect(pending).resolves.toBe('S01-B03');
  });

  it('rejects an empty sticker and an unreadable one', async () => {
    const instances = stubReader({});
    const empty = readTag();
    instances[0].onreading({ message: { records: [] } });
    await expect(empty).rejects.toThrow('no box');
    const broken = readTag();
    instances[1].onreadingerror();
    await expect(broken).rejects.toThrow('could not be read');
  });

  it('rejects when scanning is refused or cancelled', async () => {
    stubReader({ scan: () => Promise.reject(new Error('denied')) });
    await expect(readTag()).rejects.toThrow('denied');
    const controller = new AbortController();
    stubReader({});
    const pending = readTag(controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('writes the link as a url record', async () => {
    const behaviour = {};
    stubReader(behaviour);
    await writeTag('https://inv.example/#/items?addBox=S01-B03');
    expect(behaviour.written[0]).toEqual({ records: [{ recordType: 'url', data: 'https://inv.example/#/items?addBox=S01-B03' }] });
  });
});
