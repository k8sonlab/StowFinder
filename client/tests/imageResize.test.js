import { afterEach, describe, expect, it, vi } from 'vitest';
import { resizeImage } from '../src/utils/imageResize.js';

afterEach(() => vi.unstubAllGlobals());

function stubBrowser({ blob = new Blob(['jpeg'], { type: 'image/jpeg' }) } = {}) {
  const bitmap = { width: 4000, height: 3000, close: vi.fn() };
  const context = { drawImage: vi.fn() };
  const canvas = { getContext: () => context, toBlob: vi.fn((callback) => callback(blob)) };
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
  vi.spyOn(document, 'createElement').mockReturnValue(canvas);
  return { bitmap, context, canvas };
}

describe('resizeImage', () => {
  it('draws the photo at 1600 px wide as a JPEG and frees the original', async () => {
    const { bitmap, context, canvas } = stubBrowser();
    const result = await resizeImage(new File(['x'], 'a.png'));
    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(File), { imageOrientation: 'from-image' });
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(context.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1600, 1200);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.82);
    expect(result.type).toBe('image/jpeg');
    expect(bitmap.close).toHaveBeenCalled();
  });

  it('fails clearly when the browser cannot encode the image, and still frees it', async () => {
    const { bitmap } = stubBrowser({ blob: null });
    await expect(resizeImage(new File(['x'], 'a.png'))).rejects.toThrow('could not be prepared');
    expect(bitmap.close).toHaveBeenCalled();
  });
});
