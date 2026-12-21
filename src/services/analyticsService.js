import supabase from '../config/supabase.js';
import expenseService from './expenseService.js';
import budgetService from './budgetService.js';
import {
  addDaysToDateString,
  diffDaysInclusive,
  enumerateDateRange,
  getEquivalentPreviousPeriod,
  getKolkataDates,
  isWeekendDate,
  resolvePeriodRange,
} from '../utils/dateUtils.js';

const HISTORICAL_LOOKBACK_DAYS = 90;
const MIN_UNUSUAL_AMOUNT = 200;
const SMALL_EXPENSE_THRESHOLD = 200;
const MIN_SMALL_EXPENSE_COUNT = 3;

export const SPENDING_HEALTH_STATUSES = [
  'HEALTHY',
  'MODERATE',
  'NEEDS_ATTENTION',
  'OVER_BUDGET',
  'INSUFFICIENT_DATA',
];

export const HEALTH_DISCLAIMER =
  'Based only on your recorded expenses, budgets, and historical spending — not an assessment of overall financial health, creditworthiness, or investments.';

function round2(value) {
  return Number((Number.isFinite(value) ? value : 0).toFixed(2));
}

function round1(value) {
  return Number((Number.isFinite(value) ? value : 0).toFixed(1));
}

function safeDivide(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return 0;
  }
  return numerator / denominator;
}

function formatRupees(amount) {
  return `₹${Number(amount || 0).toLocaleString('en-IN')}`;
}

function normalizeDescription(description) {
  if (typeof description !== 'string') return '';
  return description
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ');
}

function computeStats(values) {
  if (!values || values.length === 0) {
    return { mean: 0, stdDev: 0 };
  }
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return { mean, stdDev: Math.sqrt(variance) };
}

function computeCategoryBreakdown(expenses, totalSpending) {
  const map = new Map();

  for (const exp of expenses) {
    const category = exp.category || 'Other';
    const amount = Number(exp.amount || 0);
    const existing = map.get(category) || { category, total: 0, transaction_count: 0 };
    existing.total += amount;
    existing.transaction_count += 1;
    map.set(category, existing);
  }

  return Array.from(map.values())
    .map((item) => ({
      category: item.category,
      total: round2(item.total),
      percentage: totalSpending > 0 ? round1((item.total / totalSpending) * 100) : 0,
      transaction_count: item.transaction_count,
      avg_transaction: round2(safeDivide(item.total, item.transaction_count)),
    }))
    .sort((a, b) => b.total - a.total);
}

function computeDailyTotals(expenses) {
  const dayMap = new Map();
  for (const exp of expenses) {
    const date = exp.expense_date;
    dayMap.set(date, round2((dayMap.get(date) || 0) + Number(exp.amount || 0)));
  }

  if (dayMap.size === 0) {
    return { highest_spending_day: null, lowest_spending_day: null, active_days: 0 };
  }

  const entries = Array.from(dayMap.entries()).map(([date, total]) => ({ date, total }));
  entries.sort((a, b) => b.total - a.total);

  return {
    highest_spending_day: entries[0],
    lowest_spending_day: entries[entries.length - 1],
    active_days: entries.length,
  };
}

function computeWeekdayVsWeekend(expenses, startDate, endDate) {
  const allDates = enumerateDateRange(startDate, endDate);
  let weekdayDays = 0;
  let weekendDays = 0;

  for (const d of allDates) {
    if (isWeekendDate(d)) {
      weekendDays += 1;
    } else {
      weekdayDays += 1;
    }
  }

  let weekdayTotal = 0;
  let weekdayTx = 0;
  let weekendTotal = 0;
  let weekendTx = 0;

  for (const exp of expenses) {
    const amount = Number(exp.amount || 0);
    if (isWeekendDate(exp.expense_date)) {
      weekendTotal += amount;
      weekendTx += 1;
    } else {
      weekdayTotal += amount;
      weekdayTx += 1;
    }
  }

  return {
    weekday_total: round2(weekdayTotal),
    weekday_days: weekdayDays,
    weekday_avg_per_day: round2(safeDivide(weekdayTotal, weekdayDays)),
    weekday_transactions: weekdayTx,
    weekend_total: round2(weekendTotal),
    weekend_days: weekendDays,
    weekend_avg_per_day: round2(safeDivide(weekendTotal, weekendDays)),
    weekend_transactions: weekendTx,
  };
}

function computeCategoryTrends(currentBreakdown, previousExpenses) {
  const prevMap = new Map();
  for (const exp of previousExpenses) {
    const cat = exp.category || 'Other';
    prevMap.set(cat, (prevMap.get(cat) || 0) + Number(exp.amount || 0));
  }

  const currMap = new Map(currentBreakdown.map((c) => [c.category, c.total]));
  const allCategories = new Set([...currMap.keys(), ...prevMap.keys()]);

  const trends = [];
  for (const category of allCategories) {
    const currentTotal = round2(currMap.get(category) || 0);
    const previousTotal = round2(prevMap.get(category) || 0);
    const difference = round2(currentTotal - previousTotal);
    const percentageChange = previousTotal > 0
      ? round1(((currentTotal - previousTotal) / previousTotal) * 100)
      : null;

    trends.push({
      category,
      current_total: currentTotal,
      previous_total: previousTotal,
      difference,
      percentage_change: percentageChange,
    });
  }

  return trends.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
}

function detectUnusualExpenses(periodExpenses, historicalExpenses) {
  const byCategory = new Map();
  const allHistoricalAmounts = [];

  for (const exp of historicalExpenses) {
    const amount = Number(exp.amount || 0);
    if (amount <= 0) continue;
    allHistoricalAmounts.push(amount);
    const cat = (exp.category || 'Other').toLowerCase();
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(amount);
  }

  const overallStats = computeStats(allHistoricalAmounts);
  const unusual = [];

  for (const exp of periodExpenses) {
    const amount = Number(exp.amount || 0);
    if (amount < MIN_UNUSUAL_AMOUNT) continue;

    const catKey = (exp.category || 'Other').toLowerCase();
    const catAmounts = byCategory.get(catKey) || [];

    // Prefer category-specific baseline when enough history exists
    if (catAmounts.length >= 3) {
      const stats = computeStats(catAmounts);
      const threshold = Math.max(stats.mean * 2.5, stats.mean + 2 * stats.stdDev);
      if (amount > threshold && stats.mean > 0) {
        const ratio = round1(amount / stats.mean);
        unusual.push({
          id: exp.id || null,
          amount: round2(amount),
          category: exp.category || 'Other',
          description: exp.description || null,
          expense_date: exp.expense_date,
          baseline_average: round2(stats.mean),
          reason: `${ratio}x your historical ${exp.category || 'Other'} average (${formatRupees(round2(stats.mean))})`,
        });
      }
      continue;
    }

    if (allHistoricalAmounts.length >= 5) {
      const threshold = Math.max(overallStats.mean * 2.5, overallStats.mean + 2 * overallStats.stdDev);
      if (amount > threshold && overallStats.mean > 0) {
        const ratio = round1(amount / overallStats.mean);
        unusual.push({
          id: exp.id || null,
          amount: round2(amount),
          category: exp.category || 'Other',
          description: exp.description || null,
          expense_date: exp.expense_date,
          baseline_average: round2(overallStats.mean),
          reason: `${ratio}x your overall historical average (${formatRupees(round2(overallStats.mean))})`,
        });
      }
    }
  }

  return unusual.sort((a, b) => b.amount - a.amount).slice(0, 5);
}

function detectRecurringPatterns(allExpenses) {
  const groups = new Map();

  for (const exp of allExpenses) {
    const descKey = normalizeDescription(exp.description);
    if (!descKey || descKey.length < 3) continue;
    const catKey = (exp.category || 'Other').toLowerCase();
    const key = `${catKey}::${descKey}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(exp);
  }

  const patterns = [];

  for (const items of groups.values()) {
    if (items.length < 2) continue;

    // Sort chronologically
    const sorted = [...items].sort((a, b) => a.expense_date.localeCompare(b.expense_date));
    const distinctDates = new Set(sorted.map((i) => i.expense_date));
    if (distinctDates.size < 2) continue;

    const amounts = sorted.map((i) => Number(i.amount || 0));
    const avgAmount = amounts.reduce((s, v) => s + v, 0) / amounts.length;
    if (avgAmount <= 0) continue;

    // Amounts should be reasonably consistent (within ±15% of average)
    const isConsistentAmount = amounts.every((a) => Math.abs(a - avgAmount) / avgAmount <= 0.15);
    if (!isConsistentAmount) continue;

    const intervals = [];
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = diffDaysInclusive(sorted[i - 1].expense_date, sorted[i].expense_date) - 1;
      if (gap > 0) intervals.push(gap);
    }

    if (intervals.length === 0) continue;
    const avgInterval = Math.round(intervals.reduce((s, v) => s + v, 0) / intervals.length);

    // Flag roughly weekly (5-9 days) or monthly (25-35 days) recurring expenses
    if ((avgInterval >= 5 && avgInterval <= 9) || (avgInterval >= 25 && avgInterval <= 35)) {
      const latest = sorted[sorted.length - 1];
      patterns.push({
        label: latest.description,
        category: latest.category || 'Other',
        average_amount: round2(avgAmount),
        occurrences: sorted.length,
        estimated_interval_days: avgInterval,
        cadence: avgInterval >= 25 ? 'monthly' : 'weekly',
        last_date: latest.expense_date,
      });
    }
  }

  return patterns.sort((a, b) => b.average_amount - a.average_amount).slice(0, 5);
}

function detectSmallFrequentExpenses(expenses) {
  const byCategory = new Map();

  for (const exp of expenses) {
    const amount = Number(exp.amount || 0);
    if (amount <= 0 || amount > SMALL_EXPENSE_THRESHOLD) continue;
    const category = exp.category || 'Other';
    const existing = byCategory.get(category) || { category, count: 0, total: 0 };
    existing.count += 1;
    existing.total += amount;
    byCategory.set(category, existing);
  }

  return Array.from(byCategory.values())
    .filter((item) => item.count >= MIN_SMALL_EXPENSE_COUNT)
    .map((item) => ({
      category: item.category,
      count: item.count,
      total: round2(item.total),
      average_amount: round2(safeDivide(item.total, item.count)),
    }))
    .sort((a, b) => b.total - a.total);
}

function computeBudgetUtilization(budgets, currentMonthExpenses, daysRemaining) {
  if (!budgets || budgets.length === 0) {
    return { overall: null, categories: [], any_exceeded: false, any_high_utilization: false };
  }

  const totalMonthSpent = currentMonthExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const byCategory = new Map();
  for (const exp of currentMonthExpenses) {
    const cat = (exp.category || 'Other').toLowerCase();
    byCategory.set(cat, (byCategory.get(cat) || 0) + Number(exp.amount || 0));
  }

  let overall = null;
  const categories = [];
  let anyExceeded = false;
  let anyHighUtilization = false;

  for (const b of budgets) {
    const spent = b.category
      ? round2(byCategory.get(b.category.toLowerCase()) || 0)
      : round2(totalMonthSpent);
    const metrics = budgetService.computeBudgetMetrics(b.amount, spent, daysRemaining);
    const entry = {
      category: b.category,
      month: b.month,
      ...metrics,
    };

    if (metrics.percent_used >= 100) anyExceeded = true;
    if (metrics.percent_used >= 80) anyHighUtilization = true;

    if (!b.category) {
      overall = entry;
    } else {
      categories.push(entry);
    }
  }

  categories.sort((a, b) => b.percent_used - a.percent_used);

  return {
    overall,
    categories,
    any_exceeded: anyExceeded,
    any_high_utilization: anyHighUtilization,
  };
}

/**
 * Transparent rule-based spending health assessment.
 */
export function assessSpendingHealth(analytics) {
  const reasons = [];

  if (!analytics || analytics.transaction_count === 0) {
    return {
      status: 'INSUFFICIENT_DATA',
      reasons: ['No recorded expenses found for this period.'],
      disclaimer: HEALTH_DISCLAIMER,
    };
  }

  const hasBudget = Boolean(
    analytics.budget_status?.overall ||
    (analytics.budget_status?.categories && analytics.budget_status.categories.length > 0)
  );
  const hasPreviousData = (analytics.comparison?.previous_total || 0) > 0;

  if (analytics.transaction_count < 2 && !hasBudget && !hasPreviousData) {
    return {
      status: 'INSUFFICIENT_DATA',
      reasons: ['Too few expenses and no budget or prior-period history to assess a trend yet.'],
      disclaimer: HEALTH_DISCLAIMER,
    };
  }

  let status = 'HEALTHY';

  const overallBudget = analytics.budget_status?.overall;
  if (analytics.budget_status?.any_exceeded) {
    status = 'OVER_BUDGET';
    if (overallBudget && overallBudget.percent_used >= 100) {
      reasons.push(
        `Overall monthly budget is exceeded (${overallBudget.percent_used}% used: ${formatRupees(overallBudget.spent)} / ${formatRupees(overallBudget.budget)}).`
      );
    }
    for (const cat of analytics.budget_status.categories) {
      if (cat.percent_used >= 100) {
        reasons.push(
          `${cat.category} budget is exceeded (${cat.percent_used}% used: ${formatRupees(cat.spent)} / ${formatRupees(cat.budget)}).`
        );
      }
    }
  }

  if (status !== 'OVER_BUDGET' && analytics.budget_status?.any_high_utilization) {
    status = 'NEEDS_ATTENTION';
    if (overallBudget && overallBudget.percent_used >= 80) {
      reasons.push(`Overall monthly budget utilization is high (${overallBudget.percent_used}%).`);
    }
    for (const cat of analytics.budget_status.categories) {
      if (cat.percent_used >= 80) {
        reasons.push(`${cat.category} budget utilization is high (${cat.percent_used}%).`);
      }
    }
  }

  const forecast = analytics.forecast;
  if (forecast?.overall_budget && forecast.estimated_month_end > forecast.overall_budget) {
    const overBy = round2(forecast.estimated_month_end - forecast.overall_budget);
    const overPct = round1((overBy / forecast.overall_budget) * 100);
    if (status === 'HEALTHY' || (status === 'MODERATE' && overPct > 10)) {
      status = overPct > 10 ? 'NEEDS_ATTENTION' : 'MODERATE';
    }
    reasons.push(
      `Estimated month-end spending (${formatRupees(forecast.estimated_month_end)}) projects ${formatRupees(overBy)} over your monthly budget.`
    );
  }

  const growthPct = analytics.comparison?.percentage_change;
  if (growthPct !== null && growthPct !== undefined) {
    if (growthPct >= 25) {
      if (status === 'HEALTHY' || status === 'MODERATE') status = 'NEEDS_ATTENTION';
      reasons.push(`Spending is up ${growthPct}% compared with the equivalent previous period.`);
    } else if (growthPct >= 10) {
      if (status === 'HEALTHY') status = 'MODERATE';
      reasons.push(`Spending is up ${growthPct}% compared with the equivalent previous period.`);
    } else if (growthPct <= -10) {
      reasons.push(`Spending is down ${Math.abs(growthPct)}% compared with the equivalent previous period.`);
    }
  }

  if (overallBudget && overallBudget.percent_used >= 60 && overallBudget.percent_used < 80) {
    if (status === 'HEALTHY') status = 'MODERATE';
    reasons.push(`Overall monthly budget is ${overallBudget.percent_used}% utilized.`);
  }

  if (analytics.unusual_expenses?.length >= 2) {
    if (status === 'HEALTHY' || status === 'MODERATE') status = 'NEEDS_ATTENTION';
    reasons.push(`${analytics.unusual_expenses.length} unusually large expenses detected compared with your history.`);
  } else if (analytics.unusual_expenses?.length === 1) {
    if (status === 'HEALTHY') status = 'MODERATE';
    reasons.push('1 unusually large expense detected compared with your history.');
  }

  if (reasons.length === 0) {
    reasons.push('Spending is within your tracked budgets and consistent with your recent history.');
  }

  return {
    status,
    reasons,
    disclaimer: HEALTH_DISCLAIMER,
  };
}

/**
 * Deterministic fallback insights structure used when Gemini is unavailable or fails validation.
 */
export function buildDeterministicInsights(analytics) {
  const observations = [];
  const budgetWarnings = [];
  const savingsOpportunities = [];
  const recommendations = [];

  if (analytics.transaction_count === 0) {
    return {
      source: 'deterministic',
      overall_summary: `No expenses were recorded for ${analytics.range.label} (${analytics.range.start_date} to ${analytics.range.end_date}).`,
      spending_health: analytics.spending_health.status,
      key_observations: ['Start logging expenses to unlock spending trends and insights.'],
      unusual_expenses: [],
      budget_warnings: [],
      savings_opportunities: [],
      recommendations: ['Try sending "Spent 350 on dinner" to record your first expense.'],
    };
  }

  const topCat = analytics.category_breakdown?.[0];
  if (topCat) {
    observations.push(
      `${topCat.category} is your highest category at ${formatRupees(topCat.total)} (${topCat.percentage}% of total).`
    );
  }

  if (analytics.comparison?.percentage_change !== null && analytics.comparison?.percentage_change !== undefined) {
    const pct = analytics.comparison.percentage_change;
    if (pct > 0) {
      observations.push(`Spending is ${pct}% higher than ${analytics.comparison.label.toLowerCase()}.`);
    } else if (pct < 0) {
      observations.push(`Positive trend: spending is ${Math.abs(pct)}% lower than ${analytics.comparison.label.toLowerCase()}.`);
    }
  }

  const wk = analytics.weekday_vs_weekend;
  if (wk && wk.weekend_days > 0 && wk.weekday_days > 0 && wk.weekend_avg_per_day > wk.weekday_avg_per_day * 1.25) {
    observations.push(
      `Weekend daily average (${formatRupees(wk.weekend_avg_per_day)}/day) is higher than weekdays (${formatRupees(wk.weekday_avg_per_day)}/day).`
    );
  }

  const smallTop = analytics.small_frequent_expenses?.[0];
  if (smallTop) {
    observations.push(
      `${smallTop.count} small ${smallTop.category} expenses added up to ${formatRupees(smallTop.total)}.`
    );
    const hypothetical = round2(smallTop.total * 0.25);
    savingsOpportunities.push({
      area: smallTop.category,
      suggestion: `Reducing small frequent ${smallTop.category} purchases by 25% could save ~${formatRupees(hypothetical)} (hypothetical estimate).`,
      hypothetical_monthly_saving: hypothetical,
      is_hypothetical_estimate: true,
    });
  }

  if (analytics.budget_status?.overall) {
    const ob = analytics.budget_status.overall;
    if (ob.percent_used >= 100) {
      budgetWarnings.push(
        `Overall monthly budget exceeded: ${formatRupees(ob.spent)} / ${formatRupees(ob.budget)} (${ob.percent_used}%).`
      );
    } else if (ob.percent_used >= 80) {
      budgetWarnings.push(
        `Overall monthly budget at ${ob.percent_used}%. ${formatRupees(ob.remaining)} remaining.`
      );
    }
  }

  for (const cat of analytics.budget_status?.categories || []) {
    if (cat.percent_used >= 80) {
      budgetWarnings.push(
        `${cat.category} budget is at ${cat.percent_used}% (${formatRupees(cat.spent)} / ${formatRupees(cat.budget)}).`
      );
    }
  }

  if (topCat && topCat.total > 0 && savingsOpportunities.length === 0) {
    const hypothetical = round2(topCat.total * 0.1);
    savingsOpportunities.push({
      area: topCat.category,
      suggestion: `Cutting ${topCat.category} spending by 10% could save ~${formatRupees(hypothetical)} (hypothetical estimate).`,
      hypothetical_monthly_saving: hypothetical,
      is_hypothetical_estimate: true,
    });
  }

  if (analytics.budget_status?.overall && analytics.budget_status.overall.remaining > 0) {
    recommendations.push(
      `Aim to stay under ${formatRupees(analytics.budget_status.overall.daily_allowance)}/day for the rest of the month.`
    );
  }
  if (topCat) {
    recommendations.push(
      `Review your top ${topCat.category} expenses (${formatRupees(topCat.total)}) for easy cutbacks.`
    );
  }

  const unusualLines = (analytics.unusual_expenses || []).map(
    (u) => `${formatRupees(u.amount)} (${u.category}${u.description ? ` — ${u.description}` : ''}, ${u.expense_date}): ${u.reason}`
  );

  return {
    source: 'deterministic',
    overall_summary: `You spent ${formatRupees(analytics.total_spending)} across ${analytics.transaction_count} transactions in ${analytics.range.label}.`,
    spending_health: analytics.spending_health.status,
    key_observations: observations,
    unusual_expenses: unusualLines,
    budget_warnings: budgetWarnings,
    savings_opportunities: savingsOpportunities,
    recommendations,
  };
}

/**
 * Pure deterministic analytics computation (unit-testable without database access).
 */
export function computeAnalyticsFromData({
  periodExpenses = [],
  previousExpenses = [],
  historicalExpenses = [],
  currentMonthExpenses = [],
  budgets = [],
  range,
  comparisonRange,
  categoryFilter = null,
  now = new Date(),
}) {
  const dates = getKolkataDates(now);

  const totalSpending = round2(
    periodExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0)
  );
  const transactionCount = periodExpenses.length;
  const averageDailySpending = round2(safeDivide(totalSpending, range.daysInRange));
  const averageTransactionAmount = round2(safeDivide(totalSpending, transactionCount));

  const categoryBreakdown = computeCategoryBreakdown(periodExpenses, totalSpending);
  const dailyTotals = computeDailyTotals(periodExpenses);

  const topExpenses = [...periodExpenses]
    .sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0))
    .slice(0, 5)
    .map((e) => ({
      amount: round2(Number(e.amount || 0)),
      category: e.category || 'Other',
      description: e.description || null,
      expense_date: e.expense_date,
    }));

  const mostFrequentCategories = [...categoryBreakdown]
    .sort((a, b) => b.transaction_count - a.transaction_count)
    .slice(0, 5)
    .map((c) => ({
      category: c.category,
      transaction_count: c.transaction_count,
      total: c.total,
    }));

  const transactionFrequencyByCategory = {};
  for (const c of categoryBreakdown) {
    transactionFrequencyByCategory[c.category] = c.transaction_count;
  }

  const weekdayVsWeekend = computeWeekdayVsWeekend(
    periodExpenses,
    range.startDate,
    range.endDate
  );

  const previousTotal = round2(
    previousExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0)
  );
  const difference = round2(totalSpending - previousTotal);
  const percentageChange = previousTotal > 0
    ? round1(((totalSpending - previousTotal) / previousTotal) * 100)
    : null;

  const comparison = {
    previous_start_date: comparisonRange.startDate,
    previous_end_date: comparisonRange.endDate,
    previous_total: previousTotal,
    current_total: totalSpending,
    difference,
    percentage_change: percentageChange,
    is_partial_month: comparisonRange.isPartialMonth,
    elapsed_days: comparisonRange.elapsedDays,
    previous_elapsed_days: comparisonRange.daysInRange,
    label: comparisonRange.label,
  };

  const categoryTrends = computeCategoryTrends(categoryBreakdown, previousExpenses);

  const budgetStatus = computeBudgetUtilization(
    budgets,
    currentMonthExpenses,
    dates.daysRemaining
  );

  const monthSpentSoFar = round2(
    currentMonthExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0)
  );
  const monthAvgDaily = round2(safeDivide(monthSpentSoFar, dates.daysElapsed));
  const estimatedMonthEnd = round2(monthAvgDaily * dates.daysInMonth);
  const overallBudgetAmount = budgetStatus.overall ? budgetStatus.overall.budget : null;

  const forecast = {
    month: dates.month,
    spent_so_far: monthSpentSoFar,
    days_elapsed: dates.daysElapsed,
    days_remaining: dates.daysRemaining,
    days_in_month: dates.daysInMonth,
    average_daily_spend: monthAvgDaily,
    estimated_month_end: estimatedMonthEnd,
    overall_budget: overallBudgetAmount,
    projected_difference: overallBudgetAmount !== null
      ? round2(overallBudgetAmount - estimatedMonthEnd)
      : null,
    is_estimate: true,
  };

  const unusualExpenses = detectUnusualExpenses(periodExpenses, historicalExpenses);
  const recurringPatterns = detectRecurringPatterns([...historicalExpenses, ...periodExpenses]);
  const smallFrequentExpenses = detectSmallFrequentExpenses(periodExpenses);

  const analytics = {
    range: {
      period: range.period,
      label: range.label,
      start_date: range.startDate,
      end_date: range.endDate,
      days_in_range: range.daysInRange,
    },
    category_filter: categoryFilter,
    total_spending: totalSpending,
    transaction_count: transactionCount,
    average_daily_spending: averageDailySpending,
    average_transaction_amount: averageTransactionAmount,
    highest_spending_day: dailyTotals.highest_spending_day,
    lowest_spending_day: dailyTotals.lowest_spending_day,
    active_days: dailyTotals.active_days,
    top_expenses: topExpenses,
    category_breakdown: categoryBreakdown,
    most_frequent_categories: mostFrequentCategories,
    transaction_frequency_by_category: transactionFrequencyByCategory,
    weekday_vs_weekend: weekdayVsWeekend,
    comparison,
    category_trends: categoryTrends,
    budget_status: budgetStatus,
    forecast,
    unusual_expenses: unusualExpenses,
    recurring_patterns: recurringPatterns,
    small_frequent_expenses: smallFrequentExpenses,
  };

  analytics.spending_health = assessSpendingHealth(analytics);
  return analytics;
}

/**
 * Strips raw IDs, phone numbers, and unnecessary records before sending aggregated analytics to Gemini.
 */
export function toGeminiAnalyticsPayload(analytics) {
  return {
    period: analytics.range,
    category_filter: analytics.category_filter,
    total_spending_inr: analytics.total_spending,
    transaction_count: analytics.transaction_count,
    average_daily_spending_inr: analytics.average_daily_spending,
    average_transaction_amount_inr: analytics.average_transaction_amount,
    highest_spending_day: analytics.highest_spending_day,
    lowest_spending_day: analytics.lowest_spending_day,
    category_breakdown: analytics.category_breakdown,
    most_frequent_categories: analytics.most_frequent_categories,
    weekday_vs_weekend: analytics.weekday_vs_weekend,
    comparison_with_previous_period: analytics.comparison,
    category_trends: (analytics.category_trends || []).slice(0, 8),
    budget_status: analytics.budget_status,
    month_end_forecast_estimate: analytics.forecast,
    unusual_expenses: (analytics.unusual_expenses || []).map((u) => ({
      amount: u.amount,
      category: u.category,
      description: u.description,
      date: u.expense_date,
      reason: u.reason,
    })),
    recurring_patterns: analytics.recurring_patterns,
    small_frequent_expenses: analytics.small_frequent_expenses,
    rule_based_spending_health: analytics.spending_health,
  };
}

/**
 * Fetches minimal scoped data from Supabase and computes deterministic analytics for a user.
 */
export async function getSpendingAnalytics(phoneNumber, options = {}, now = new Date()) {
  const user = await expenseService.findUserByPhone(phoneNumber);
  const range = resolvePeriodRange(options, now);
  const comparisonRange = getEquivalentPreviousPeriod(range, now);
  const dates = getKolkataDates(now);
  const categoryFilter = options.category && options.category.trim()
    ? options.category.trim()
    : null;

  if (!user) {
    return computeAnalyticsFromData({
      range,
      comparisonRange,
      categoryFilter,
      now,
    });
  }

  // Single query covering history, comparison window, current month, and selected range
  const historyStart = addDaysToDateString(range.startDate, -HISTORICAL_LOOKBACK_DAYS);
  const earliestDate = [historyStart, comparisonRange.startDate, dates.currentMonthStart]
    .sort()[0];
  const latestDate = [range.endDate, dates.today].sort().pop();

  const [expensesResult, budgetsResult] = await Promise.all([
    supabase
      .from('expenses')
      .select('id, amount, category, description, expense_date')
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .gte('expense_date', earliestDate)
      .lte('expense_date', latestDate)
      .order('expense_date', { ascending: false }),
    supabase
      .from('budgets')
      .select('id, category, month, amount')
      .eq('user_id', user.id)
      .eq('month', dates.month),
  ]);

  if (expensesResult.error) {
    throw new Error(`Failed to fetch expenses for analytics: ${expensesResult.error.message}`);
  }
  if (budgetsResult.error) {
    throw new Error(`Failed to fetch budgets for analytics: ${budgetsResult.error.message}`);
  }

  const allExpenses = expensesResult.data || [];
  const allBudgets = budgetsResult.data || [];

  const matchesCategory = (exp) => {
    if (!categoryFilter) return true;
    return (exp.category || 'Other').toLowerCase() === categoryFilter.toLowerCase();
  };

  const periodExpenses = allExpenses.filter(
    (e) => e.expense_date >= range.startDate && e.expense_date <= range.endDate && matchesCategory(e)
  );
  const previousExpenses = allExpenses.filter(
    (e) =>
      e.expense_date >= comparisonRange.startDate &&
      e.expense_date <= comparisonRange.endDate &&
      matchesCategory(e)
  );
  // Historical baseline excludes the selected period to avoid self-skewing outlier checks
  const historicalExpenses = allExpenses.filter(
    (e) => e.expense_date < range.startDate && matchesCategory(e)
  );
  const currentMonthExpenses = allExpenses.filter(
    (e) => e.expense_date >= dates.currentMonthStart && e.expense_date <= dates.currentMonthEnd
  );

  return computeAnalyticsFromData({
    periodExpenses,
    previousExpenses,
    historicalExpenses,
    currentMonthExpenses,
    budgets: allBudgets,
    range,
    comparisonRange,
    categoryFilter,
    now,
  });
}

export default {
  SPENDING_HEALTH_STATUSES,
  HEALTH_DISCLAIMER,
  computeAnalyticsFromData,
  assessSpendingHealth,
  buildDeterministicInsights,
  toGeminiAnalyticsPayload,
  getSpendingAnalytics,
};
