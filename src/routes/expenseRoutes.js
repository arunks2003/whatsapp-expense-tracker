const express = require('express');
const expenseService = require('../services/expenseService');

const router = express.Router();

/**
 * Validates that a date string is in YYYY-MM-DD format and represents a real date.
 */
function isValidDateString(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(dateStr);
}

/**
 * POST /api/expenses
 * Adds a single new expense (and creates the user if they don't exist).
 */
router.post('/', async (req, res) => {
  try {
    const { phone_number, name, amount, category, description, expense_date } = req.body;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number is required and must be a non-empty string.',
      });
    }

    const parsedAmount = Number(amount);
    if (amount === undefined || amount === null || amount === '' || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        status: 'error',
        message: 'amount is required and must be a positive number.',
      });
    }

    if (!category || typeof category !== 'string' || !category.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'category is required and must be a non-empty string.',
      });
    }

    if (expense_date && !isValidDateString(expense_date)) {
      return res.status(400).json({
        status: 'error',
        message: 'expense_date must be a valid date in YYYY-MM-DD format.',
      });
    }

    const result = await expenseService.addExpense({
      phoneNumber: phone_number.trim(),
      name: typeof name === 'string' && name.trim() ? name.trim() : null,
      amount: parsedAmount,
      category: category.trim(),
      description: typeof description === 'string' ? description.trim() : null,
      expenseDate: expense_date || null,
    });

    return res.status(201).json({
      status: 'ok',
      message: 'Expense added successfully',
      data: result.expense,
    });
  } catch (err) {
    console.error('Error adding expense:', err.message);
    return res.status(500).json({
      status: 'error',
      message: err.message,
    });
  }
});

/**
 * POST /api/expenses/batch
 * Atomically adds multiple expenses for a user.
 */
router.post('/batch', async (req, res) => {
  try {
    const { phone_number, name, expenses } = req.body;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number is required and must be a non-empty string.',
      });
    }

    if (!Array.isArray(expenses) || expenses.length === 0) {
      return res.status(400).json({
        status: 'error',
        message: 'expenses must be a non-empty array.',
      });
    }

    for (let i = 0; i < expenses.length; i += 1) {
      const item = expenses[i];
      const parsedAmount = Number(item?.amount);
      if (item?.amount === undefined || item?.amount === null || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({
          status: 'error',
          message: `expenses[${i}].amount must be a positive number.`,
        });
      }
      if (!item?.category || typeof item.category !== 'string' || !item.category.trim()) {
        return res.status(400).json({
          status: 'error',
          message: `expenses[${i}].category is required.`,
        });
      }
      if (item?.expense_date && !isValidDateString(item.expense_date)) {
        return res.status(400).json({
          status: 'error',
          message: `expenses[${i}].expense_date must be in YYYY-MM-DD format.`,
        });
      }
    }

    const result = await expenseService.addMultipleExpenses({
      phoneNumber: phone_number.trim(),
      name: typeof name === 'string' && name.trim() ? name.trim() : null,
      expenses: expenses.map((item) => ({
        amount: Number(item.amount),
        category: item.category.trim(),
        description: typeof item.description === 'string' ? item.description.trim() : null,
        expenseDate: item.expense_date || null,
      })),
    });

    return res.status(201).json({
      status: 'ok',
      message: `${result.expenses.length} expenses added successfully`,
      count: result.expenses.length,
      data: result.expenses,
    });
  } catch (err) {
    console.error('Error adding batch expenses:', err.message);
    return res.status(500).json({
      status: 'error',
      message: err.message,
    });
  }
});

/**
 * GET /api/expenses?phone_number=...&date=YYYY-MM-DD&start_date=...&end_date=...&category=...
 * Retrieves expenses for a phone number, with optional date, date-range, and category filters.
 */
router.get('/', async (req, res) => {
  try {
    const { phone_number, date, start_date, end_date, category } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number query parameter is required.',
      });
    }

    if (date && !isValidDateString(date)) {
      return res.status(400).json({
        status: 'error',
        message: 'date query parameter must be in YYYY-MM-DD format.',
      });
    }
    if (start_date && !isValidDateString(start_date)) {
      return res.status(400).json({
        status: 'error',
        message: 'start_date query parameter must be in YYYY-MM-DD format.',
      });
    }
    if (end_date && !isValidDateString(end_date)) {
      return res.status(400).json({
        status: 'error',
        message: 'end_date query parameter must be in YYYY-MM-DD format.',
      });
    }

    const expenses = await expenseService.getExpenses({
      phoneNumber: phone_number.trim(),
      date: date || null,
      startDate: start_date || null,
      endDate: end_date || null,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
    });

    if (expenses === null) {
      return res.status(404).json({
        status: 'error',
        message: 'No user found with this phone_number.',
      });
    }

    return res.status(200).json({
      status: 'ok',
      count: expenses.length,
      data: expenses,
    });
  } catch (err) {
    console.error('Error fetching expenses:', err.message);
    return res.status(500).json({
      status: 'error',
      message: err.message,
    });
  }
});

/**
 * GET /api/expenses/summary?phone_number=...&start_date=...&end_date=...&category=...
 * Returns today's, current month's, and overall total spending (or custom range/category total).
 */
router.get('/summary', async (req, res) => {
  try {
    const { phone_number, start_date, end_date, category } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number query parameter is required.',
      });
    }

    if (start_date && !isValidDateString(start_date)) {
      return res.status(400).json({
        status: 'error',
        message: 'start_date query parameter must be in YYYY-MM-DD format.',
      });
    }
    if (end_date && !isValidDateString(end_date)) {
      return res.status(400).json({
        status: 'error',
        message: 'end_date query parameter must be in YYYY-MM-DD format.',
      });
    }

    const summary = await expenseService.getTotalSpending(phone_number.trim(), {
      startDate: start_date || null,
      endDate: end_date || null,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
    });

    if (summary === null) {
      return res.status(404).json({
        status: 'error',
        message: 'No user found with this phone_number.',
      });
    }

    return res.status(200).json({
      status: 'ok',
      data: summary,
    });
  } catch (err) {
    console.error('Error calculating total spending:', err.message);
    return res.status(500).json({
      status: 'error',
      message: err.message,
    });
  }
});

/**
 * GET /api/expenses/categories?phone_number=...
 * Returns category-wise spending for the current month.
 */
router.get('/categories', async (req, res) => {
  try {
    const { phone_number, start_date, end_date, category } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number query parameter is required.',
      });
    }

    const categories = await expenseService.getCategoryWiseSpending(phone_number.trim(), {
      startDate: start_date || null,
      endDate: end_date || null,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
    });

    if (categories === null) {
      return res.status(404).json({
        status: 'error',
        message: 'No user found with this phone_number.',
      });
    }

    return res.status(200).json({
      status: 'ok',
      data: categories,
    });
  } catch (err) {
    console.error('Error calculating category-wise spending:', err.message);
    return res.status(500).json({
      status: 'error',
      message: err.message,
    });
  }
});

/**
 * GET /api/expenses/top?phone_number=...&limit=5
 * Returns top N largest expenses for the user.
 */
router.get('/top', async (req, res) => {
  try {
    const { phone_number, limit, start_date, end_date } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number query parameter is required.',
      });
    }

    const topExpenses = await expenseService.getTopExpenses({
      phoneNumber: phone_number.trim(),
      limit: limit ? Number(limit) : 5,
      startDate: start_date || null,
      endDate: end_date || null,
    });

    if (topExpenses === null) {
      return res.status(404).json({
        status: 'error',
        message: 'No user found with this phone_number.',
      });
    }

    return res.status(200).json({
      status: 'ok',
      count: topExpenses.length,
      data: topExpenses,
    });
  } catch (err) {
    console.error('Error fetching top expenses:', err.message);
    return res.status(500).json({
      status: 'error',
      message: err.message,
    });
  }
});

/**
 * GET /api/expenses/compare?phone_number=...
 * Compares current-month spending against previous-month spending.
 */
router.get('/compare', async (req, res) => {
  try {
    const { phone_number } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number query parameter is required.',
      });
    }

    const comparison = await expenseService.getMonthComparison(phone_number.trim());

    if (comparison === null) {
      return res.status(404).json({
        status: 'error',
        message: 'No user found with this phone_number.',
      });
    }

    return res.status(200).json({
      status: 'ok',
      data: comparison,
    });
  } catch (err) {
    console.error('Error comparing monthly spending:', err.message);
    return res.status(500).json({
      status: 'error',
      message: err.message,
    });
  }
});

/**
 * PATCH /api/expenses/last
 * Updates the user's most recently recorded expense.
 */
router.patch('/last', async (req, res) => {
  try {
    const { phone_number, amount, category, description, expense_date } = req.body;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number is required.',
      });
    }

    if (amount !== undefined && amount !== null) {
      const parsedAmount = Number(amount);
      if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({
          status: 'error',
          message: 'amount must be a positive number.',
        });
      }
    }

    if (expense_date && !isValidDateString(expense_date)) {
      return res.status(400).json({
        status: 'error',
        message: 'expense_date must be in YYYY-MM-DD format.',
      });
    }

    const result = await expenseService.updateLastExpense(phone_number.trim(), {
      amount,
      category,
      description,
      expenseDate: expense_date,
    });

    if (result.status === 'user_not_found' || result.status === 'no_expense_found') {
      return res.status(404).json({
        status: 'error',
        message: 'No expense found to update for this phone_number.',
      });
    }

    if (result.status === 'no_updates_provided') {
      return res.status(400).json({
        status: 'error',
        message: 'Provide at least one field to update (amount, category, description, or expense_date).',
      });
    }

    return res.status(200).json({
      status: 'ok',
      message: 'Last expense updated successfully',
      data: result.expense,
    });
  } catch (err) {
    console.error('Error updating last expense:', err.message);
    return res.status(500).json({
      status: 'error',
      message: err.message,
    });
  }
});

/**
 * DELETE /api/expenses/last?phone_number=...&confirm=true
 * Deletes the user's most recently recorded expense only when confirm=true is explicitly passed.
 */
router.delete('/last', async (req, res) => {
  try {
    const { phone_number, confirm } = req.query;

    if (!phone_number || typeof phone_number !== 'string' || !phone_number.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'phone_number query parameter is required.',
      });
    }

    if (confirm !== 'true') {
      return res.status(400).json({
        status: 'error',
        message: 'Explicit confirmation required. Pass confirm=true to delete the last expense.',
      });
    }

    const lastExpense = await expenseService.getLastExpense(phone_number.trim());
    if (!lastExpense) {
      return res.status(404).json({
        status: 'error',
        message: 'No expense found to delete for this phone_number.',
      });
    }

    const deleted = await expenseService.deleteExpenseById(phone_number.trim(), lastExpense.id);

    return res.status(200).json({
      status: 'ok',
      message: 'Last expense deleted successfully',
      data: deleted,
    });
  } catch (err) {
    console.error('Error deleting last expense:', err.message);
    return res.status(500).json({
      status: 'error',
      message: err.message,
    });
  }
});

module.exports = router;
