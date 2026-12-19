const supabase = require('../config/supabase');

const IST_TIMEZONE = 'Asia/Kolkata';

/**
 * Formats a JavaScript Date object as YYYY-MM-DD in the Asia/Kolkata timezone.
 */
function formatDate(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Returns today's date, current month range, and previous month range (YYYY-MM-DD in Asia/Kolkata).
 */
function getDateRanges() {
  const today = formatDate(new Date());
  const [yearStr, monthStr] = today.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  const monthStart = `${yearStr}-${monthStr}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEnd = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;

  // Previous month range
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMonthStr = String(prevMonth).padStart(2, '0');
  const prevMonthStart = `${prevYear}-${prevMonthStr}-01`;
  const prevLastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const prevMonthEnd = `${prevYear}-${prevMonthStr}-${String(prevLastDay).padStart(2, '0')}`;

  return {
    today,
    monthStart,
    monthEnd,
    prevMonthStart,
    prevMonthEnd,
  };
}

/**
 * Finds a user by phone number. Returns null if not found.
 */
async function findUserByPhone(phoneNumber) {
  const { data, error } = await supabase
    .from('users')
    .select('id, phone_number, name, created_at')
    .eq('phone_number', phoneNumber)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to look up user: ${error.message}`);
  }

  return data;
}

/**
 * Finds a user by phone number, or creates one if they do not exist yet.
 */
async function findOrCreateUser(phoneNumber, name = null) {
  const existingUser = await findUserByPhone(phoneNumber);
  if (existingUser) {
    return existingUser;
  }

  const { data: newUser, error } = await supabase
    .from('users')
    .insert({
      phone_number: phoneNumber,
      name,
    })
    .select('id, phone_number, name, created_at')
    .single();

  if (error) {
    throw new Error(`Failed to create user: ${error.message}`);
  }

  return newUser;
}

/**
 * Adds a single new expense for the given phone number.
 */
async function addExpense({
  phoneNumber,
  name,
  amount,
  category,
  description,
  expenseDate,
}) {
  const result = await addMultipleExpenses({
    phoneNumber,
    name,
    expenses: [{ amount, category, description, expenseDate }],
  });

  return {
    user: result.user,
    expense: result.expenses[0],
  };
}

/**
 * Atomically saves one or more expenses in a single SQL INSERT to prevent partial records.
 */
async function addMultipleExpenses({ phoneNumber, name = null, expenses }) {
  if (!Array.isArray(expenses) || expenses.length === 0) {
    throw new Error('At least one expense is required.');
  }

  const today = formatDate(new Date());

  // Validate all items before touching the database
  const validatedRows = expenses.map((item, index) => {
    const parsedAmount = Number(item.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      throw new Error(`Invalid amount at item ${index + 1}.`);
    }
    if (!item.category || typeof item.category !== 'string' || !item.category.trim()) {
      throw new Error(`Invalid category at item ${index + 1}.`);
    }

    return {
      amount: parsedAmount,
      category: item.category.trim(),
      description: typeof item.description === 'string' && item.description.trim()
        ? item.description.trim()
        : null,
      expense_date: item.expenseDate || today,
    };
  });

  const user = await findOrCreateUser(phoneNumber, name);

  const rowsToInsert = validatedRows.map((row) => ({
    user_id: user.id,
    ...row,
  }));

  const { data: inserted, error } = await supabase
    .from('expenses')
    .insert(rowsToInsert)
    .select('id, user_id, amount, category, description, expense_date, created_at');

  if (error) {
    throw new Error(`Failed to save expenses: ${error.message}`);
  }

  return { user, expenses: inserted };
}

/**
 * Retrieves expenses for a user, with optional date, date range, and category filters.
 */
async function getExpenses({ phoneNumber, date, startDate, endDate, category }) {
  const user = await findUserByPhone(phoneNumber);
  if (!user) {
    return null;
  }

  let query = supabase
    .from('expenses')
    .select('id, amount, category, description, expense_date, created_at')
    .eq('user_id', user.id)
    .order('expense_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (date) {
    query = query.eq('expense_date', date);
  } else {
    if (startDate) {
      query = query.gte('expense_date', startDate);
    }
    if (endDate) {
      query = query.lte('expense_date', endDate);
    }
  }

  if (category) {
    query = query.ilike('category', category.trim());
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(`Failed to fetch expenses: ${error.message}`);
  }

  return data;
}

/**
 * Helper to run a SQL SUM(amount) query for a user with optional date bounds and category.
 */
async function sumExpensesForRange(userId, startDate = null, endDate = null, category = null) {
  let query = supabase
    .from('expenses')
    .select('total:amount.sum()')
    .eq('user_id', userId);

  if (startDate) {
    query = query.gte('expense_date', startDate);
  }
  if (endDate) {
    query = query.lte('expense_date', endDate);
  }
  if (category) {
    query = query.ilike('category', category.trim());
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(`Failed to calculate total spending: ${error.message}`);
  }

  const total = data && data[0] && data[0].total !== null ? Number(data[0].total) : 0;
  return total;
}

/**
 * Calculates today's, current month's, and overall total spending using SQL queries.
 */
async function getTotalSpending(phoneNumber, options = {}) {
  const user = await findUserByPhone(phoneNumber);
  if (!user) {
    return null;
  }

  const { startDate = null, endDate = null, category = null } = options;

  // If a custom date range or category is provided, return the filtered SQL total
  if (startDate || endDate || category) {
    const total = await sumExpensesForRange(user.id, startDate, endDate, category);
    return { total, startDate, endDate, category };
  }

  const { today, monthStart, monthEnd } = getDateRanges();

  const [todayTotal, monthTotal, overallTotal] = await Promise.all([
    sumExpensesForRange(user.id, today, today),
    sumExpensesForRange(user.id, monthStart, monthEnd),
    sumExpensesForRange(user.id),
  ]);

  return {
    today: todayTotal,
    current_month: monthTotal,
    overall: overallTotal,
  };
}

/**
 * Calculates category-wise spending for the current month (or a custom date range) using SQL GROUP BY.
 */
async function getCategoryWiseSpending(phoneNumber, options = {}) {
  const user = await findUserByPhone(phoneNumber);
  if (!user) {
    return null;
  }

  const { monthStart, monthEnd } = getDateRanges();
  const startDate = options.startDate || monthStart;
  const endDate = options.endDate || monthEnd;

  let query = supabase
    .from('expenses')
    .select('category, total:amount.sum()')
    .eq('user_id', user.id)
    .gte('expense_date', startDate)
    .lte('expense_date', endDate);

  if (options.category) {
    query = query.ilike('category', options.category.trim());
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(`Failed to calculate category-wise spending: ${error.message}`);
  }

  return data.map((row) => ({
    category: row.category,
    total: row.total !== null ? Number(row.total) : 0,
  }));
}

/**
 * Compares current-month spending against previous-month spending using SQL SUM queries.
 */
async function getMonthComparison(phoneNumber) {
  const user = await findUserByPhone(phoneNumber);
  if (!user) {
    return null;
  }

  const { monthStart, monthEnd, prevMonthStart, prevMonthEnd } = getDateRanges();

  const [currentMonthTotal, previousMonthTotal] = await Promise.all([
    sumExpensesForRange(user.id, monthStart, monthEnd),
    sumExpensesForRange(user.id, prevMonthStart, prevMonthEnd),
  ]);

  const difference = currentMonthTotal - previousMonthTotal;
  const percentageChange = previousMonthTotal > 0
    ? Number(((difference / previousMonthTotal) * 100).toFixed(1))
    : null;

  return {
    current_month: currentMonthTotal,
    previous_month: previousMonthTotal,
    difference,
    percentage_change: percentageChange,
  };
}

/**
 * Retrieves the top N largest expenses for a user (optionally filtered by date range).
 */
async function getTopExpenses({ phoneNumber, limit = 5, startDate = null, endDate = null }) {
  const user = await findUserByPhone(phoneNumber);
  if (!user) {
    return null;
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 5, 1), 20);

  let query = supabase
    .from('expenses')
    .select('id, amount, category, description, expense_date, created_at')
    .eq('user_id', user.id)
    .order('amount', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  if (startDate) {
    query = query.gte('expense_date', startDate);
  }
  if (endDate) {
    query = query.lte('expense_date', endDate);
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(`Failed to fetch top expenses: ${error.message}`);
  }

  return data;
}

/**
 * Returns the most recently recorded expense for a user.
 */
async function getLastExpense(phoneNumber) {
  const user = await findUserByPhone(phoneNumber);
  if (!user) {
    return null;
  }

  const { data, error } = await supabase
    .from('expenses')
    .select('id, user_id, amount, category, description, expense_date, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch last expense: ${error.message}`);
  }

  return data;
}

/**
 * Updates the most recently recorded expense for a user (strictly scoped to user.id).
 */
async function updateLastExpense(phoneNumber, updates) {
  const user = await findUserByPhone(phoneNumber);
  if (!user) {
    return { status: 'user_not_found' };
  }

  const lastExpense = await getLastExpense(phoneNumber);
  if (!lastExpense) {
    return { status: 'no_expense_found' };
  }

  const fieldsToUpdate = {};
  if (updates.amount !== undefined && updates.amount !== null) {
    fieldsToUpdate.amount = Number(updates.amount);
  }
  if (updates.category !== undefined && updates.category !== null) {
    fieldsToUpdate.category = updates.category.trim();
  }
  if (updates.description !== undefined && updates.description !== null) {
    fieldsToUpdate.description = updates.description.trim();
  }
  if (updates.expenseDate !== undefined && updates.expenseDate !== null) {
    fieldsToUpdate.expense_date = updates.expenseDate;
  }

  if (Object.keys(fieldsToUpdate).length === 0) {
    return { status: 'no_updates_provided' };
  }

  const { data, error } = await supabase
    .from('expenses')
    .update(fieldsToUpdate)
    .eq('id', lastExpense.id)
    .eq('user_id', user.id)
    .select('id, user_id, amount, category, description, expense_date, created_at')
    .single();

  if (error) {
    throw new Error(`Failed to update expense: ${error.message}`);
  }

  return { status: 'updated', expense: data };
}

/**
 * Deletes a specific expense by ID, strictly scoped to the user's ID.
 */
async function deleteExpenseById(phoneNumber, expenseId) {
  const user = await findUserByPhone(phoneNumber);
  if (!user) {
    return null;
  }

  const { data, error } = await supabase
    .from('expenses')
    .delete()
    .eq('id', expenseId)
    .eq('user_id', user.id)
    .select('id, amount, category, description, expense_date')
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to delete expense: ${error.message}`);
  }

  return data;
}

module.exports = {
  formatDate,
  getDateRanges,
  findUserByPhone,
  findOrCreateUser,
  sumExpensesForRange,
  addExpense,
  addMultipleExpenses,
  getExpenses,
  getTotalSpending,
  getCategoryWiseSpending,
  getMonthComparison,
  getTopExpenses,
  getLastExpense,
  updateLastExpense,
  deleteExpenseById,
};
