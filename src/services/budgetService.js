import supabase from '../config/supabase.js';
import expenseService from './expenseService.js';
import { getBoundsForMonth, getKolkataDates } from '../utils/dateUtils.js';

const ALERT_THRESHOLDS = [50, 80, 100];

/**
 * Returns current month (YYYY-MM), monthStart/monthEnd (YYYY-MM-DD),
 * daysInMonth, daysElapsed, and daysRemaining in Asia/Kolkata timezone.
 */
export function getMonthTimeInfo(now = new Date()) {
  const dates = getKolkataDates(now);
  return {
    today: dates.today,
    month: dates.month,
    monthStart: dates.currentMonthStart,
    monthEnd: dates.currentMonthEnd,
    daysInMonth: dates.daysInMonth,
    daysElapsed: dates.daysElapsed,
    daysRemaining: dates.daysRemaining,
  };
}

/**
 * Pure helper to compute remaining budget, percentage used, and daily allowance.
 */
export function computeBudgetMetrics(budgetAmount, spentAmount, daysRemaining) {
  const limit = Number(budgetAmount);
  const spent = Number(spentAmount || 0);
  const remaining = limit - spent;
  const percentUsed = limit > 0 ? Number(((spent / limit) * 100).toFixed(1)) : 0;
  const dailyAllowance = remaining > 0
    ? Number((remaining / Math.max(daysRemaining, 1)).toFixed(2))
    : 0;

  return {
    budget: limit,
    spent,
    remaining,
    percent_used: percentUsed,
    daily_allowance: dailyAllowance,
    days_remaining: daysRemaining,
  };
}

/**
 * Finds an existing budget for a user, category (null = overall), and month.
 */
async function findBudget(userId, category, month) {
  let query = supabase
    .from('budgets')
    .select('id, user_id, category, month, amount, created_at, updated_at')
    .eq('user_id', userId)
    .eq('month', month);

  if (category) {
    query = query.ilike('category', category.trim());
  } else {
    query = query.is('category', null);
  }

  const { data, error } = await query.maybeSingle();
  if (error) {
    throw new Error(`Failed to look up budget: ${error.message}`);
  }
  return data;
}

/**
 * Creates a new monthly budget. Prevents duplicates for the same user, category, and month.
 */
export async function setBudget({ phoneNumber, category = null, amount, month = null }) {
  const parsedAmount = Number(amount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    throw new Error('Budget amount must be a positive number.');
  }

  const targetMonth = month || getMonthTimeInfo().month;
  const normalizedCategory = category && category.trim() ? category.trim() : null;
  const user = await expenseService.findOrCreateUser(phoneNumber);

  const existing = await findBudget(user.id, normalizedCategory, targetMonth);
  if (existing) {
    return { status: 'already_exists', budget: existing };
  }

  const { data, error } = await supabase
    .from('budgets')
    .insert({
      user_id: user.id,
      category: normalizedCategory,
      month: targetMonth,
      amount: parsedAmount,
    })
    .select('id, user_id, category, month, amount, created_at, updated_at')
    .single();

  if (error) {
    throw new Error(`Failed to create budget: ${error.message}`);
  }

  return { status: 'created', budget: data };
}

/**
 * Updates an existing monthly budget and resets alert history for that budget
 * so thresholds can be re-evaluated cleanly against the new limit.
 */
export async function updateBudget({ phoneNumber, category = null, amount, month = null }) {
  const parsedAmount = Number(amount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    throw new Error('Budget amount must be a positive number.');
  }

  const targetMonth = month || getMonthTimeInfo().month;
  const normalizedCategory = category && category.trim() ? category.trim() : null;
  const user = await expenseService.findUserByPhone(phoneNumber);
  if (!user) {
    return { status: 'not_found' };
  }

  const existing = await findBudget(user.id, normalizedCategory, targetMonth);
  if (!existing) {
    return { status: 'not_found' };
  }

  const { data, error } = await supabase
    .from('budgets')
    .update({
      amount: parsedAmount,
      updated_at: new Date().toISOString(),
    })
    .eq('id', existing.id)
    .eq('user_id', user.id)
    .select('id, user_id, category, month, amount, created_at, updated_at')
    .single();

  if (error) {
    throw new Error(`Failed to update budget: ${error.message}`);
  }

  await supabase
    .from('budget_alerts')
    .delete()
    .eq('budget_id', existing.id)
    .eq('user_id', user.id);

  return { status: 'updated', budget: data };
}

/**
 * Deletes a monthly budget for the authorized user.
 */
export async function deleteBudget({ phoneNumber, category = null, month = null }) {
  const targetMonth = month || getMonthTimeInfo().month;
  const normalizedCategory = category && category.trim() ? category.trim() : null;
  const user = await expenseService.findUserByPhone(phoneNumber);
  if (!user) {
    return null;
  }

  const existing = await findBudget(user.id, normalizedCategory, targetMonth);
  if (!existing) {
    return null;
  }

  const { data, error } = await supabase
    .from('budgets')
    .delete()
    .eq('id', existing.id)
    .eq('user_id', user.id)
    .select('id, category, month, amount')
    .single();

  if (error) {
    throw new Error(`Failed to delete budget: ${error.message}`);
  }

  return data;
}

/**
 * Gets status (spent, remaining, percent_used, daily_allowance) for a specific budget.
 */
export async function getBudgetStatus({ phoneNumber, category = null, month = null }) {
  const timeInfo = getMonthTimeInfo();
  const targetMonth = month || timeInfo.month;
  const normalizedCategory = category && category.trim() ? category.trim() : null;
  const user = await expenseService.findUserByPhone(phoneNumber);

  if (!user) {
    return null;
  }

  const budget = await findBudget(user.id, normalizedCategory, targetMonth);
  if (!budget) {
    return null;
  }

  const { startDate, endDate } = getBoundsForMonth(targetMonth);
  const spent = await expenseService.sumExpensesForRange(
    user.id,
    startDate,
    endDate,
    budget.category
  );

  const daysRemaining = targetMonth === timeInfo.month ? timeInfo.daysRemaining : 0;
  const metrics = computeBudgetMetrics(budget.amount, spent, daysRemaining);

  return {
    id: budget.id,
    category: budget.category,
    month: budget.month,
    ...metrics,
  };
}

/**
 * Lists all budgets for a user in the given month with SQL-calculated spending and utilization.
 */
export async function listBudgets({ phoneNumber, month = null }) {
  const timeInfo = getMonthTimeInfo();
  const targetMonth = month || timeInfo.month;
  const user = await expenseService.findUserByPhone(phoneNumber);

  if (!user) {
    return null;
  }

  const { data: budgets, error } = await supabase
    .from('budgets')
    .select('id, category, month, amount')
    .eq('user_id', user.id)
    .eq('month', targetMonth)
    .order('category', { ascending: true, nullsFirst: true });

  if (error) {
    throw new Error(`Failed to list budgets: ${error.message}`);
  }

  if (!budgets || budgets.length === 0) {
    return [];
  }

  const { startDate, endDate } = getBoundsForMonth(targetMonth);
  const daysRemaining = targetMonth === timeInfo.month ? timeInfo.daysRemaining : 0;

  return Promise.all(
    budgets.map(async (b) => {
      const spent = await expenseService.sumExpensesForRange(
        user.id,
        startDate,
        endDate,
        b.category
      );
      return {
        id: b.id,
        category: b.category,
        month: b.month,
        ...computeBudgetMetrics(b.amount, spent, daysRemaining),
      };
    })
  );
}

/**
 * Calculates an estimated month-end spending forecast based on average daily spending so far.
 */
export async function getSpendingForecast(phoneNumber) {
  const user = await expenseService.findUserByPhone(phoneNumber);
  if (!user) {
    return null;
  }

  const { month, monthStart, monthEnd, daysInMonth, daysElapsed, daysRemaining } = getMonthTimeInfo();
  const spentSoFar = await expenseService.sumExpensesForRange(user.id, monthStart, monthEnd);

  const averageDailySpend = Number((spentSoFar / daysElapsed).toFixed(2));
  const estimatedMonthEnd = Number((averageDailySpend * daysInMonth).toFixed(2));
  const overallBudget = await findBudget(user.id, null, month);

  return {
    month,
    spent_so_far: spentSoFar,
    days_elapsed: daysElapsed,
    days_remaining: daysRemaining,
    days_in_month: daysInMonth,
    average_daily_spend: averageDailySpend,
    estimated_month_end: estimatedMonthEnd,
    overall_budget: overallBudget ? Number(overallBudget.amount) : null,
  };
}

/**
 * Checks whether any overall or touched category budgets crossed 50%, 80%, or 100%.
 * Persists sent thresholds in budget_alerts to prevent duplicate notifications.
 */
export async function checkAndRecordBudgetAlerts(phoneNumber, categoriesTouched = []) {
  const user = await expenseService.findUserByPhone(phoneNumber);
  if (!user) {
    return [];
  }

  const { month, monthStart, monthEnd } = getMonthTimeInfo();

  const { data: budgets, error } = await supabase
    .from('budgets')
    .select('id, category, month, amount')
    .eq('user_id', user.id)
    .eq('month', month);

  if (error || !budgets || budgets.length === 0) {
    return [];
  }

  const touchedLower = new Set(
    categoriesTouched.filter(Boolean).map((c) => c.trim().toLowerCase())
  );

  const relevantBudgets = budgets.filter(
    (b) => b.category === null || touchedLower.has(b.category.toLowerCase())
  );

  const newAlerts = [];

  for (const budget of relevantBudgets) {
    const spent = await expenseService.sumExpensesForRange(
      user.id,
      monthStart,
      monthEnd,
      budget.category
    );
    const limit = Number(budget.amount);
    const percentUsed = limit > 0 ? (spent / limit) * 100 : 0;

    const crossedThresholds = ALERT_THRESHOLDS.filter((t) => percentUsed >= t);
    if (crossedThresholds.length === 0) {
      continue;
    }

    const { data: existingAlerts } = await supabase
      .from('budget_alerts')
      .select('threshold')
      .eq('budget_id', budget.id)
      .eq('month', month);

    const alreadySent = new Set((existingAlerts || []).map((a) => a.threshold));
    const unsentThresholds = crossedThresholds.filter((t) => !alreadySent.has(t));

    if (unsentThresholds.length === 0) {
      continue;
    }

    const rowsToInsert = unsentThresholds.map((threshold) => ({
      budget_id: budget.id,
      user_id: user.id,
      month,
      threshold,
    }));

    const { error: insertErr } = await supabase
      .from('budget_alerts')
      .insert(rowsToInsert);

    if (insertErr) {
      console.error('Failed to record budget alert:', insertErr.message);
      continue;
    }

    const highestThreshold = Math.max(...unsentThresholds);
    newAlerts.push({
      category: budget.category,
      threshold: highestThreshold,
      budget: limit,
      spent,
      remaining: limit - spent,
      percent_used: Number(percentUsed.toFixed(1)),
    });
  }

  return newAlerts;
}

export default {
  getMonthTimeInfo,
  computeBudgetMetrics,
  setBudget,
  updateBudget,
  deleteBudget,
  getBudgetStatus,
  listBudgets,
  getSpendingForecast,
  checkAndRecordBudgetAlerts,
};
