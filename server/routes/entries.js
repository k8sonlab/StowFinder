import express from 'express';
import { Entry } from '../models/customCategories.js';
import { sendApiError } from '../utils/httpErrors.js';

// Items of user-defined categories. Each belongs to one category and carries its quantity, notes and the
// values of that category's fields, keyed by field key.
const router = express.Router();

router.get('/', async (req, res) => {
  try {
    res.json(await Entry.getAll({
      category_id: req.query.category_id,
      container_id: req.query.container_id,
      search: req.query.search
    }));
  } catch (error) {
    sendApiError(res, error);
  }
});

router.get('/:id', async (req, res) => {
  try {
    const entry = await Entry.getById(req.params.id);
    if (!entry) return res.status(404).json({ error: 'Item not found' });
    res.json(entry);
  } catch (error) {
    sendApiError(res, error);
  }
});

router.post('/', async (req, res) => {
  try {
    res.status(201).json(await Entry.create(req.body || {}));
  } catch (error) {
    sendApiError(res, error);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const entry = await Entry.update(req.params.id, req.body || {});
    if (!entry) return res.status(404).json({ error: 'Item not found' });
    res.json(entry);
  } catch (error) {
    sendApiError(res, error);
  }
});

// Same contract as the older items: the caller says what quantity it saw, and a changed quantity is a conflict
router.patch('/:id/quantity', async (req, res) => {
  const { quantity, expected_quantity: expected } = req.body || {};
  const valid = (value) => Number.isInteger(value) && value >= 0 && value <= 2147483647;
  if (!valid(quantity) || !valid(expected) || Object.keys(req.body).some((key) => !['quantity', 'expected_quantity'].includes(key))) {
    return res.status(400).json({ error: 'Provide a whole-number quantity between 0 and 2147483647 and an integer expected_quantity only.' });
  }
  try {
    const result = await Entry.setQuantity(req.params.id, quantity, expected);
    if (result.notFound) return res.status(404).json({ error: 'Item not found' });
    if (result.conflict) {
      return res.status(409).json({ error: 'Quantity changed since you started editing. Review the current quantity and try again.', quantity: result.quantity });
    }
    res.json(result.entry);
  } catch (error) {
    sendApiError(res, error);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const result = await Entry.delete(req.params.id);
    if (!result) return res.status(404).json({ error: 'Item not found' });
    res.json({ message: 'Item deleted' });
  } catch (error) {
    sendApiError(res, error);
  }
});

export default router;
