const express = require('express');
const budgetService = require('../services/budgetService');

const router = express.Router();

function isValidMonth(monthStr) {
  return typeof monthStr === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthStr);
}

/**
 * POST /api/budgets
 * Creates a monthly budget (overall when category is omitted/null, or category-specific).
 */
router.post('/', async (req, res) => {
  try {
    const { phone_number, category, amount, month } = req.body;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number is required.',
      });
    }

    const parsedAmount = Number(amount);
    if (amount === undefined || amount === null || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        status: 'error',
        message: 'amount is required and must be a positive number.',
      });
    }

    if (month && !isValidMonth(month)) {
      return res.status(400).json({
        status: 'error',
        message: 'month must be in YYYY-MM format.',
      });
    }

    const result = await budgetService.setBudget({
      phoneNumber: phone_number.trim(),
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

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({ status: 'error', message: 'phone_number is required.' });
    }

    const parsedAmount = Number(amount);
    if (amount === undefined || amount === null || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        status: 'error',
        message: 'amount is required and must be a positive number.',
      });
    }

    if (month && !isValidMonth(month)) {
      return res.status(400).json({ status: 'error', message: 'month must be in YYYY-MM format.' });
    }

    const result = await budgetService.updateBudget({
      phoneNumber: phone_number.trim(),
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
      amount: parsedAmount,
      month: month || null,
    });

    if (result.status === 'not_found') {
      return res.status(404).json({
        status: 'error',
        message: 'No matching budget found to update.',
      });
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
 * Lists all budgets for the month with spending and utilization.
 */
router.get('/', async (req, res) => {
  try {
    const { phone_number, month } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({ status: 'error', message: 'phone_number query parameter is required.' });
    }

    if (month && !isValidMonth(month)) {
      return res.status(400).json({ status: 'error', message: 'month must be in YYYY-MM format.' });
    }

    const budgets = await budgetService.listBudgets({
      phoneNumber: phone_number.trim(),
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
 * Returns spending, remaining amount, percentage used, and daily allowance for a budget.
 */
router.get('/status', async (req, res) => {
  try {
    const { phone_number, category, month } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({ status: 'error', message: 'phone_number query parameter is required.' });
    }

    if (month && !isValidMonth(month)) {
      return res.status(400).json({ status: 'error', message: 'month must be in YYYY-MM format.' });
    }

    const status = await budgetService.getBudgetStatus({
      phoneNumber: phone_number.trim(),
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
 * Returns an estimated month-end spending forecast based on average daily spending so far.
 */
router.get('/forecast', async (req, res) => {
  try {
    const { phone_number } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({ status: 'error', message: 'phone_number query parameter is required.' });
    }

    const forecast = await budgetService.getSpendingForecast(phone_number.trim());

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
 * Deletes a monthly budget.
 */
router.delete('/', async (req, res) => {
  try {
    const { phone_number, category, month } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({ status: 'error', message: 'phone_number query parameter is required.' });
    }

    if (month && !isValidMonth(month)) {
      return res.status(400).json({ status: 'error', message: 'month must be in YYYY-MM format.' });
    }

    const deleted = await budgetService.deleteBudget({
      phoneNumber: phone_number.trim(),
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

module.exports = router;
