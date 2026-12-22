import express from 'express';
import { Category } from '../models/index.js';
import { CategoryField } from '../models/customCategories.js';
import { moveCategory, previewMove } from '../models/categoryMove.js';
import { sendError, sendApiError } from '../utils/httpErrors.js';
import { commitCsvImport, previewCsvImport } from '../utils/csvImport.js';

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const categories = await Category.getAll();
    res.json(categories);
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/', async (req, res) => {
  try {
    const { name, emoji } = req.body;
    const category = await Category.create(name, emoji);
    res.status(201).json(category);
  } catch (error) {
    if (error?.name === 'ApiError') return sendApiError(res, error);
    sendError(res, error, 400);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const category = await Category.update(req.params.id, req.body || {});
    if (!category) return res.status(404).json({ error: 'Category not found' });
    res.json(category);
  } catch (error) {
    sendApiError(res, error);
  }
});

// The fields a category defines, in display order
router.get('/:id/fields', async (req, res) => {
  try {
    res.json(await CategoryField.listForCategory(req.params.id));
  } catch (error) {
    sendApiError(res, error);
  }
});

// Saves the order of all the fields at once: { field_ids: [...] } in display order
router.put('/:id/fields/order', async (req, res) => {
  try {
    res.json(await CategoryField.reorder(req.params.id, req.body?.field_ids));
  } catch (error) {
    sendApiError(res, error);
  }
});

router.post('/:id/fields', async (req, res) => {
  try {
    res.status(201).json(await CategoryField.create(req.params.id, req.body || {}));
  } catch (error) {
    sendApiError(res, error);
  }
});

// Checks a CSV file against this category and reports what an import would create (nothing is saved)
router.post('/:id/import/preview', async (req, res) => {
  try {
    res.json(await previewCsvImport(req.params.id, req.body || {}));
  } catch (error) {
    sendApiError(res, error);
  }
});

// Imports a CSV file into this category: every row is saved in one transaction, or nothing is
router.post('/:id/import', async (req, res) => {
  try {
    res.status(201).json(await commitCsvImport(req.params.id, req.body || {}));
  } catch (error) {
    sendApiError(res, error);
  }
});

// What moving the items of this category into another would do (nothing is changed)
router.post('/:id/move/preview', async (req, res) => {
  try {
    res.json(await previewMove(req.params.id, req.body || {}));
  } catch (error) {
    sendApiError(res, error);
  }
});

// Moves every item into another category, mapping fields, and deletes this one (unless delete_source is false)
router.post('/:id/move', async (req, res) => {
  try {
    res.json(await moveCategory(req.params.id, req.body || {}));
  } catch (error) {
    sendApiError(res, error);
  }
});

// A category that holds items is only deleted with ?force=true, which deletes its items too
router.delete('/:id', async (req, res) => {
  try {
    const category = await Category.delete(req.params.id, { force: ['true', '1'].includes(String(req.query.force)) });
    if (!category) {
      return res.status(404).json({ error: 'Category not found' });
    }
    res.json({ message: 'Category deleted', deleted_items: category.deleted_items, deleted_fields: category.deleted_fields });
  } catch (error) {
    sendApiError(res, error);
  }
});

export default router;
