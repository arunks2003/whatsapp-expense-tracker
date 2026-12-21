import express from 'express';
import expenseService from '../services/expenseService.js';
import { isValidDateString } from '../utils/dateUtils.js';

const router = express.Router();

function requirePhoneParam(phoneNumber, res) {
  if (!phoneNumber || typeof phoneNumber !== 'string' || !phoneNumber.trim()) {
    res.status(400).json({
      status: 'error',
      message: 'phone_number is required and must be a non-empty string.',
    });
    return null;
  }
  return phoneNumber.trim();
}

function validateOptionalDate(value, fieldName, res) {
  if (value && !isValidDateString(value)) {
    res.status(400).json({
      status: 'error',
      message: `${fieldName} must be a valid date in YYYY-MM-DD format.`,
    });
    return false;
  }
  return true;
}

/**
 * POST /api/expenses
 * Adds a single new expense (and creates the user if they don't exist).
 */
router.post('/', async (req, res) => {
  try {
    const { phone_number, name, amount, category, description, expense_date } = req.body;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;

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

    if (!validateOptionalDate(expense_date, 'expense_date', res)) return;

    const result = await expenseService.addExpense({
      phoneNumber: phone,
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
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * POST /api/expenses/batch
 * Atomically adds multiple expenses for a user.
 */
router.post('/batch', async (req, res) => {
  try {
    const { phone_number, name, expenses } = req.body;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;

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
      if (!validateOptionalDate(item?.expense_date, `expenses[${i}].expense_date`, res)) return;
    }

    const result = await expenseService.addMultipleExpenses({
      phoneNumber: phone,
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
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/expenses?phone_number=...&date=YYYY-MM-DD&start_date=...&end_date=...&category=...
 */
router.get('/', async (req, res) => {
  try {
    const { phone_number, date, start_date, end_date, category } = req.query;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;
    if (!validateOptionalDate(date, 'date', res)) return;
    if (!validateOptionalDate(start_date, 'start_date', res)) return;
    if (!validateOptionalDate(end_date, 'end_date', res)) return;

    const expenses = await expenseService.getExpenses({
      phoneNumber: phone,
      date: date || null,
      startDate: start_date || null,
      endDate: end_date || null,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
    });

    if (expenses === null) {
      return res.status(404).json({ status: 'error', message: 'No user found with this phone_number.' });
    }

    return res.status(200).json({
      status: 'ok',
      count: expenses.length,
      data: expenses,
    });
  } catch (err) {
    console.error('Error fetching expenses:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/expenses/summary?phone_number=...&start_date=...&end_date=...&category=...
 */
router.get('/summary', async (req, res) => {
  try {
    const { phone_number, start_date, end_date, category } = req.query;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;
    if (!validateOptionalDate(start_date, 'start_date', res)) return;
    if (!validateOptionalDate(end_date, 'end_date', res)) return;

    const summary = await expenseService.getTotalSpending(phone, {
      startDate: start_date || null,
      endDate: end_date || null,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
    });

    if (summary === null) {
      return res.status(404).json({ status: 'error', message: 'No user found with this phone_number.' });
    }

    return res.status(200).json({ status: 'ok', data: summary });
  } catch (err) {
    console.error('Error calculating total spending:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/expenses/categories?phone_number=...
 */
router.get('/categories', async (req, res) => {
  try {
    const { phone_number, start_date, end_date, category } = req.query;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;
    if (!validateOptionalDate(start_date, 'start_date', res)) return;
    if (!validateOptionalDate(end_date, 'end_date', res)) return;

    const categories = await expenseService.getCategoryWiseSpending(phone, {
      startDate: start_date || null,
      endDate: end_date || null,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
    });

    if (categories === null) {
      return res.status(404).json({ status: 'error', message: 'No user found with this phone_number.' });
    }

    return res.status(200).json({ status: 'ok', data: categories });
  } catch (err) {
    console.error('Error calculating category-wise spending:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/expenses/top?phone_number=...&limit=5
 */
router.get('/top', async (req, res) => {
  try {
    const { phone_number, limit, start_date, end_date } = req.query;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;
    if (!validateOptionalDate(start_date, 'start_date', res)) return;
    if (!validateOptionalDate(end_date, 'end_date', res)) return;

    const topExpenses = await expenseService.getTopExpenses({
      phoneNumber: phone,
      limit: limit ? Number(limit) : 5,
      startDate: start_date || null,
      endDate: end_date || null,
    });

    if (topExpenses === null) {
      return res.status(404).json({ status: 'error', message: 'No user found with this phone_number.' });
    }

    return res.status(200).json({
      status: 'ok',
      count: topExpenses.length,
      data: topExpenses,
    });
  } catch (err) {
    console.error('Error fetching top expenses:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/expenses/compare?phone_number=...
 */
router.get('/compare', async (req, res) => {
  try {
    const phone = requirePhoneParam(req.query.phone_number, res);
    if (!phone) return;

    const comparison = await expenseService.getMonthComparison(phone);
    if (comparison === null) {
      return res.status(404).json({ status: 'error', message: 'No user found with this phone_number.' });
    }

    return res.status(200).json({ status: 'ok', data: comparison });
  } catch (err) {
    console.error('Error comparing monthly spending:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * PATCH /api/expenses/last
 */
router.patch('/last', async (req, res) => {
  try {
    const { phone_number, amount, category, description, expense_date } = req.body;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;

    if (amount !== undefined && amount !== null) {
      const parsedAmount = Number(amount);
      if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ status: 'error', message: 'amount must be a positive number.' });
      }
    }

    if (!validateOptionalDate(expense_date, 'expense_date', res)) return;

    const result = await expenseService.updateLastExpense(phone, {
      amount,
      category,
      description,
      expenseDate: expense_date,
    });

    if (result.status === 'user_not_found' || result.status === 'no_expense_found') {
      return res.status(404).json({ status: 'error', message: 'No expense found to update for this phone_number.' });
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
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * DELETE /api/expenses/last?phone_number=...&confirm=true
 */
router.delete('/last', async (req, res) => {
  try {
    const { phone_number, confirm } = req.query;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;

    if (confirm !== 'true') {
      return res.status(400).json({
        status: 'error',
        message: 'Explicit confirmation required. Pass confirm=true to delete the last expense.',
      });
    }

    const lastExpense = await expenseService.getLastExpense(phone);
    if (!lastExpense) {
      return res.status(404).json({ status: 'error', message: 'No expense found to delete for this phone_number.' });
    }

    const deleted = await expenseService.deleteExpenseById(phone, lastExpense.id);

    return res.status(200).json({
      status: 'ok',
      message: 'Last expense soft-deleted successfully',
      data: deleted,
    });
  } catch (err) {
    console.error('Error deleting last expense:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/expenses/deleted?phone_number=...
 * Lists soft-deleted expenses for a user.
 */
router.get('/deleted', async (req, res) => {
  try {
    const phone = requirePhoneParam(req.query.phone_number, res);
    if (!phone) return;

    const deletedExpenses = await expenseService.getDeletedExpenses(phone);
    if (deletedExpenses === null) {
      return res.status(404).json({ status: 'error', message: 'No user found with this phone_number.' });
    }

    return res.status(200).json({
      status: 'ok',
      count: deletedExpenses.length,
      data: deletedExpenses,
    });
  } catch (err) {
    console.error('Error fetching deleted expenses:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * POST /api/expenses/restore-last
 * Restores the most recently soft-deleted expense for a user.
 */
router.post('/restore-last', async (req, res) => {
  try {
    const phone = requirePhoneParam(req.body.phone_number, res);
    if (!phone) return;

    const result = await expenseService.restoreLastDeletedExpense(phone);
    if (result.status !== 'restored') {
      return res.status(404).json({
        status: 'error',
        message: 'No deleted expense found to restore.',
      });
    }

    return res.status(200).json({
      status: 'ok',
      message: 'Last deleted expense restored successfully',
      data: result.expense,
    });
  } catch (err) {
    console.error('Error restoring deleted expense:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * DELETE /api/expenses/:id?phone_number=...&confirm=true
 * Soft-deletes a specific expense by ID when confirm=true is explicitly passed.
 */
router.delete('/:id', async (req, res) => {
  try {
    const { phone_number, confirm } = req.query;

    const phone = requirePhoneParam(phone_number, res);
    if (!phone) return;

    if (confirm !== 'true') {
      return res.status(400).json({
        status: 'error',
        message: 'Explicit confirmation required. Pass confirm=true to delete this expense.',
      });
    }

    const deleted = await expenseService.deleteExpenseById(phone, req.params.id);
    if (!deleted) {
      return res.status(404).json({
        status: 'error',
        message: 'No active expense found with this id for this phone_number.',
      });
    }

    return res.status(200).json({
      status: 'ok',
      message: 'Expense soft-deleted successfully',
      data: deleted,
    });
  } catch (err) {
    console.error('Error deleting expense by id:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

export default router;
