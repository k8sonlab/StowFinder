import express from 'express';
import { Shelf, Box } from '../models/index.js';
import { sendError } from '../utils/httpErrors.js';

const router = express.Router();

// Shelves
router.get('/shelves', async (req, res) => {
  try {
    const shelves = await Shelf.getAll();
    res.json(shelves);
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/shelves', async (req, res) => {
  try {
    const { shelf_code, location, notes } = req.body;
    const shelf = await Shelf.create(shelf_code, location, notes);
    res.status(201).json(shelf);
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.put('/shelves/:id', async (req, res) => {
  try {
    const { shelf_code, location, notes } = req.body;
    let changes = [];
    if (shelf_code !== undefined) {
      const renamed = await Shelf.rename(req.params.id, shelf_code);
      if (!renamed) return res.status(404).json({ error: 'Location not found' });
      changes = renamed.changes;
    }
    const shelf = await Shelf.update(req.params.id, { location, notes });
    if (!shelf) return res.status(404).json({ error: 'Location not found' });
    res.json({ ...shelf, relabeled: changes });
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.put('/shelves/:id/move-boxes', async (req, res) => {
  try {
    const { shelf_id } = req.body;
    if (!shelf_id) return res.status(400).json({ error: 'shelf_id is required' });
    const changes = await Shelf.moveBoxes(req.params.id, shelf_id);
    if (!changes) return res.status(404).json({ error: 'Location not found' });
    res.json({ moved: changes });
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.delete('/shelves/:id', async (req, res) => {
  try {
    const shelf = await Shelf.delete(req.params.id);
    if (!shelf) return res.status(404).json({ error: 'Location not found' });
    res.json({ message: 'Location deleted' });
  } catch (error) {
    sendError(res, error, 400);
  }
});

// Boxes
router.get('/boxes', async (req, res) => {
  try {
    const boxes = await Box.getAll();
    res.json(boxes);
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/boxes/shelf/:shelf_id', async (req, res) => {
  try {
    const boxes = await Box.getByShelfId(req.params.shelf_id);
    res.json(boxes);
  } catch (error) {
    sendError(res, error);
  }
});

// The ID a new container of this type would get on a location (shown before it is added)
router.get('/shelves/:id/next-container-id', async (req, res) => {
  try {
    res.json(await Box.nextId(req.params.id, req.query.type_id || null));
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.post('/boxes', async (req, res) => {
  try {
    const { shelf_id, storage_id, box_name, box_type, type_id } = req.body;
    const box = await Box.create(shelf_id, storage_id, box_name, box_type, type_id);
    res.status(201).json(box);
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.put('/boxes/:id', async (req, res) => {
  try {
    const { box_name, box_type, type_id, rename_id } = req.body;
    const box = await Box.update(req.params.id, { box_name, box_type, type_id, rename_id: rename_id === true });
    if (!box) return res.status(404).json({ error: 'Container not found' });
    res.json(box);
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.put('/boxes/:id/move', async (req, res) => {
  try {
    const { shelf_id } = req.body;
    if (!shelf_id) return res.status(400).json({ error: 'shelf_id is required' });
    const box = await Box.move(req.params.id, shelf_id);
    if (!box) return res.status(404).json({ error: 'Container not found' });
    res.json(box);
  } catch (error) {
    sendError(res, error, 400);
  }
});

router.delete('/boxes/:id', async (req, res) => {
  try {
    const box = await Box.delete(req.params.id);
    if (!box) {
      return res.status(404).json({ error: 'Container not found' });
    }
    res.json({ message: 'Container deleted' });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
