import express from 'express';
import { Photo, Hotspot } from '../models/photos.js';
import { sendError } from '../utils/httpErrors.js';
import { IMAGE_TYPES, requireContentType } from '../utils/requireContentType.js';

const router = express.Router();

// The browser shrinks photos before uploading (about 0.3-0.6 MB); this is a generous ceiling
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_CAPTION = 255;

// The type comes from the file's own first bytes, never from its name or the declared Content-Type.
// SVG is deliberately not accepted: it can carry scripts.
export function detectImageType(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const rawImage = [requireContentType(IMAGE_TYPES), express.raw({ type: () => true, limit: MAX_PHOTO_BYTES })];

function readImage(req) {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new Error('No photo was uploaded.');
  const mime_type = detectImageType(req.body);
  if (!mime_type) throw new Error('Only JPEG, PNG and WebP photos can be uploaded.');
  return { mime_type, data: req.body };
}

function readCaption(value) {
  const caption = String(value ?? '').trim();
  if (caption.length > MAX_CAPTION) throw new Error(`The caption can be at most ${MAX_CAPTION} characters.`);
  return caption;
}

// A body that is too large is reported by express.raw; turn it into a clear message
function tooLarge(error, req, res, next) {
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: `The photo is too large (limit ${MAX_PHOTO_BYTES / 1024 / 1024} MB).` });
  }
  next(error);
}

router.get('/', async (req, res) => {
  try {
    res.json(await Photo.getAll());
  } catch (error) {
    sendError(res, error);
  }
});

// Every shelf/box code that appears on a photo, with the photo and square to open
router.get('/locator', async (req, res) => {
  try {
    res.json(await Hotspot.locator());
  } catch (error) {
    sendError(res, error);
  }
});

// Photos that show a given shelf, box or photo
router.get('/by-target/:type/:id', async (req, res) => {
  try {
    res.json(await Hotspot.findByTarget(req.params.type, req.params.id));
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.post('/', rawImage, tooLarge, async (req, res) => {
  try {
    const image = readImage(req);
    const photo = await Photo.create({ caption: readCaption(req.query.caption), ...image });
    res.status(201).json(photo);
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.get('/:id', async (req, res) => {
  try {
    const photo = await Photo.getById(req.params.id);
    if (!photo) return res.status(404).json({ error: 'Photo not found' });
    res.json({ ...photo, hotspots: await Hotspot.getForPhoto(photo.id) });
  } catch (error) {
    sendError(res, error);
  }
});

// The picture itself. The ETag comes from the version number, so a repeat view costs only a 304
// and the image column is not read at all.
router.get('/:id/image', async (req, res) => {
  try {
    const photo = await Photo.getById(req.params.id);
    if (!photo) return res.status(404).json({ error: 'Photo not found' });
    const etag = `"photo-${photo.id}-v${photo.version}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    const image = await Photo.getImage(photo.id);
    res.setHeader('Content-Type', image.mime_type);
    res.setHeader('Content-Length', image.data.length);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(image.data);
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/:id/image', rawImage, tooLarge, async (req, res) => {
  try {
    if (!(await Photo.getById(req.params.id))) return res.status(404).json({ error: 'Photo not found' });
    res.json(await Photo.replaceImage(req.params.id, readImage(req)));
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const caption = readCaption(req.body?.caption);
    const photo = await Photo.updateCaption(req.params.id, caption);
    if (!photo) return res.status(404).json({ error: 'Photo not found' });
    res.json(photo);
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.put('/:id/hotspots', async (req, res) => {
  try {
    if (!(await Photo.getById(req.params.id))) return res.status(404).json({ error: 'Photo not found' });
    res.json(await Hotspot.replaceForPhoto(req.params.id, req.body?.hotspots));
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    if (!(await Photo.delete(req.params.id))) return res.status(404).json({ error: 'Photo not found' });
    res.json({ message: 'Photo deleted' });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
