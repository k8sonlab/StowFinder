// Shrinks a photo in the browser before upload. Phone cameras produce 5-10 MB files; 1600 px wide at
// JPEG quality 0.82 is about 0.3-0.6 MB and still shows every shelf clearly.
export const MAX_SIDE = 1600;

export function fitWithin(width, height, maxSide = MAX_SIDE) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export async function resizeImage(file, { maxSide = MAX_SIDE, quality = 0.82 } = {}) {
  // "from-image" applies the camera's rotation, so portrait photos are not stored sideways
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) throw new Error('This image could not be prepared for upload.');
    return blob;
  } finally {
    bitmap.close?.();
  }
}
