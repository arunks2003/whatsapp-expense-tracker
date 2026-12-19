import express from 'express';
import budgetService from '../services/budgetService.js';
import { isValidMonthString } from '../utils/dateUtils.js';

const router = express.Router();

function requirePhoneParam(phoneNumber, res) {
  if (!phoneNumber || typeof phoneNumber !== 'string' || !phoneNumber.trim()) {
    res.status(400).json({ status: 'error', message: 'phone_number is required.' });
    return null;
  }
  return phoneNumber.trim();
}

function validateOptionalMonth(month, res) {
  if (month && !isValidMonthString(month)) {
    res.status(400).json({ status: 'error', message: 'month must be in YYYY-MM format.' });
    return false;
  }
  return true;
}

/**
 * POST /api/budgets
 * Creates a monthly budget (overall when category is omitted/null, or category-specific).
 */
router.post('/', async (req, res) => {
  try {
    const { phone_number, category, amount, month } = req.body;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;

    const parsedAmount = Number(amount);
    if (amount === undefined || amount === null || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        status: 'error',
        message: 'amount is required and must be a positive number.',
      });
    }

    if (!validateOptionalMonth(month, res)) return;

    const result = await budgetService.setBudget({
      phoneNumber: phone,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
      amount: parsedAmount,
      month: month || null,
    });

    if (result.status === 'already_exists') {
      return res.status(409).json({
        status: 'error',
        message: 'A budget for this category and month already exists. Use PUT /api/budgets to update it.',
        data: result.budget,
      });
    }

    return res.status(201).json({
      status: 'ok',
      message: 'Budget created successfully',
      data: result.budget,
    });
  } catch (err) {
    console.error('Error creating budget:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * PUT /api/budgets
 * Updates an existing monthly budget.
 */
router.put('/', async (req, res) => {
  try {
    const { phone_number, category, amount, month } = req.body;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;

    const parsedAmount = Number(amount);
    if (amount === undefined || amount === null || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        status: 'error',
        message: 'amount is required and must be a positive number.',
      });
    }

    if (!validateOptionalMonth(month, res)) return;

    const result = await budgetService.updateBudget({
      phoneNumber: phone,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
      amount: parsedAmount,
      month: month || null,
    });

    if (result.status === 'not_found') {
      return res.status(404).json({ status: 'error', message: 'No matching budget found to update.' });
    }

    return res.status(200).json({
      status: 'ok',
      message: 'Budget updated successfully',
      data: result.budget,
    });
  } catch (err) {
    console.error('Error updating budget:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/budgets?phone_number=...&month=YYYY-MM
 */
router.get('/', async (req, res) => {
  try {
    const { phone_number, month } = req.query;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;
    if (!validateOptionalMonth(month, res)) return;

    const budgets = await budgetService.listBudgets({
      phoneNumber: phone,
      month: month || null,
    });

    if (budgets === null) {
      return res.status(404).json({ status: 'error', message: 'No user found with this phone_number.' });
    }

    return res.status(200).json({
      status: 'ok',
      count: budgets.length,
      data: budgets,
    });
  } catch (err) {
    console.error('Error listing budgets:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/budgets/status?phone_number=...&category=...&month=YYYY-MM
 */
router.get('/status', async (req, res) => {
  try {
    const { phone_number, category, month } = req.query;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;
    if (!validateOptionalMonth(month, res)) return;

    const status = await budgetService.getBudgetStatus({
      phoneNumber: phone,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
      month: month || null,
    });

    if (!status) {
      return res.status(404).json({ status: 'error', message: 'No matching budget found.' });
    }

    return res.status(200).json({ status: 'ok', data: status });
  } catch (err) {
    console.error('Error fetching budget status:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/budgets/forecast?phone_number=...
 */
router.get('/forecast', async (req, res) => {
  try {
    const phone = requirePhoneParam(req.query.phone_number, res);
    if (!phone) return;

    const forecast = await budgetService.getSpendingForecast(phone);

    if (!forecast) {
      return res.status(404).json({ status: 'error', message: 'No user found with this phone_number.' });
    }

    return res.status(200).json({ status: 'ok', data: forecast });
  } catch (err) {
    console.error('Error calculating spending forecast:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * DELETE /api/budgets?phone_number=...&category=...&month=YYYY-MM
 */
router.delete('/', async (req, res) => {
  try {
    const { phone_number, category, month } = req.query;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;
    if (!validateOptionalMonth(month, res)) return;

    const deleted = await budgetService.deleteBudget({
      phoneNumber: phone,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
      month: month || null,
    });

    if (!deleted) {
      return res.status(404).json({ status: 'error', message: 'No matching budget found to delete.' });
    }

    return res.status(200).json({
      status: 'ok',
      message: 'Budget deleted successfully',
      data: deleted,
    });
  } catch (err) {
    console.error('Error deleting budget:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

export default router;
