import express from 'express';
import { ContainerType } from '../models/containerTypes.js';
import { sendApiError } from '../utils/httpErrors.js';

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    res.json(await ContainerType.getAll());
  } catch (error) {
    sendApiError(res, error);
  }
});

router.post('/', async (req, res) => {
  try {
    res.status(201).json(await ContainerType.create(req.body || {}));
  } catch (error) {
    sendApiError(res, error);
  }
});

router.put('/order', async (req, res) => {
  try {
    res.json(await ContainerType.reorder(req.body?.ids));
  } catch (error) {
    sendApiError(res, error);
  }
});

router.put('/:id', async (req, res) => {
  try {
    res.json(await ContainerType.update(req.params.id, req.body || {}));
  } catch (error) {
    sendApiError(res, error);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    await ContainerType.remove(req.params.id);
    res.json({ message: 'Container type deleted' });
  } catch (error) {
    sendApiError(res, error);
  }
});

export default router;
