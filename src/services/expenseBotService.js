import geminiService from './gemini.service.js';
import expenseService from './expenseService.js';
import budgetService from './budgetService.js';
import reliabilityService from './reliabilityService.js';
import analyticsService from './analyticsService.js';
import aiInsightsService from './aiInsightsService.js';

const DELETE_CONFIRMATION_TTL_MS = 5 * 60 * 1000;

const CONFIRM_WORDS = new Set(['yes', 'y', 'confirm', 'haan', 'ha', 'ok', 'delete']);
const CANCEL_WORDS = new Set(['no', 'n', 'cancel', 'nahi', 'na', 'stop']);

function formatRupees(amount) {
  return `₹${Number(amount || 0).toLocaleString('en-IN')}`;
}

export function getHelpMessage() {
  return [
    '🤖 *WhatsApp Expense Tracker — Help*',
    '',
    '💸 *Add Expenses* (single or multiple):',
    '• _Spent 350 on dinner_',
    '• _Spent 120 on metro and 80 on coffee_',
    '• _Kal 200 groceries_ (English / Hindi / Hinglish)',
    '',
    '📊 *Summaries & Insights*:',
    '• _How much did I spend today?_',
    '• _How much have I spent this month?_',
    '• _How much did I spend last week?_',
    '• _Food spending this month_',
    '• _Show category-wise spending_',
    '• _Compare this month with last month_',
    '• _Show top 5 expenses_',
    '• _Show today\'s expenses_',
    '',
    '✏️ *Edit, Delete or Restore Last Expense*:',
    '• _Actually dinner was 400_',
    '• _Change last expense category to Transport_',
    '• _Delete last expense_ (soft delete, asks for confirmation)',
    '• _Delete 350 expense_ (or pick from matches if multiple)',
    '• _Restore last deleted expense_',
    '',
    '🎯 *Budgets & Forecasts*:',
    '• _Set monthly budget 15000_',
    '• _Set Food budget 4000_',
    '• _Update Food budget to 5000_',
    '• _How much budget is left?_',
    '• _Show my budgets_',
    '• _How much can I spend per day?_',
    '• _What is my spending forecast?_',
    '',
    '🧠 *AI Analytics & Insights*:',
    '• _Analyze my spending this month_',
    '• _Where am I spending too much?_',
    '• _How can I save more money?_',
    '• _Am I spending more than last month?_',
    '• _Show my unusual expenses_',
    '• _Analyze my food expenses_',
    '• _How much do I spend on weekends?_',
    '• _What is my spending health?_',
  ].join('\n');
}

function getHealthBadge(status) {
  switch (status) {
    case 'HEALTHY':
      return '🟢 *HEALTHY*';
    case 'MODERATE':
      return '🟡 *MODERATE*';
    case 'NEEDS_ATTENTION':
      return '🟠 *NEEDS ATTENTION*';
    case 'OVER_BUDGET':
      return '🔴 *OVER BUDGET*';
    case 'INSUFFICIENT_DATA':
    default:
      return '⚪ *INSUFFICIENT DATA*';
  }
}

function formatComparisonLine(comparison) {
  if (!comparison) return null;
  if (comparison.previous_total <= 0) {
    return `• Previous (${comparison.previous_start_date} to ${comparison.previous_end_date}): No recorded spending`;
  }
  const diffAbs = formatRupees(Math.abs(comparison.difference));
  const partialTag = comparison.is_partial_month ? ' (equivalent elapsed days)' : '';
  if (comparison.difference > 0) {
    return `• vs ${comparison.previous_start_date}–${comparison.previous_end_date}${partialTag}: *+${diffAbs} (+${comparison.percentage_change}%)* 📈`;
  }
  if (comparison.difference < 0) {
    return `• vs ${comparison.previous_start_date}–${comparison.previous_end_date}${partialTag}: *-${diffAbs} (${comparison.percentage_change}%)* 📉`;
  }
  return `• vs ${comparison.previous_start_date}–${comparison.previous_end_date}${partialTag}: Same as previous period`;
}

function formatTopCategories(categories, limit = 4) {
  return categories.slice(0, limit).map(
    (c) => `• *${c.category}*: ${formatRupees(c.total)} (${c.percentage}%, ${c.transaction_count} tx)`
  );
}

function formatAnalyticsReport(analytics, insights, mode = 'overview') {
  const titleMap = {
    overview: '📊 *Spending Analysis*',
    trends: '📈 *Spending Trends*',
    unusual: '🔎 *Unusual Expenses*',
    savings: '💡 *Savings Opportunities*',
    health: '🩺 *Spending Health*',
    weekend: '📅 *Weekday vs Weekend Spending*',
    category: analytics.category_filter
      ? `🍽️ *${analytics.category_filter} Expense Analysis*`
      : '📊 *Category Analysis*',
  };

  const title = titleMap[mode] || '📊 *Spending Analysis*';
  const lines = [
    title,
    `_${analytics.range.label} (${analytics.range.start_date} to ${analytics.range.end_date})_`,
  ];

  if (analytics.transaction_count === 0) {
    lines.push('', '📭 No recorded expenses found for this period.');
    return lines.join('\n');
  }

  lines.push(
    '',
    `💰 Total: *${formatRupees(analytics.total_spending)}* (${analytics.transaction_count} transactions)`,
    `• Avg/day: *${formatRupees(analytics.average_daily_spending)}* | Avg/tx: *${formatRupees(analytics.average_transaction_amount)}*`
  );

  // Mode-specific numeric sections
  if (mode === 'weekend') {
    const wk = analytics.weekday_vs_weekend;
    lines.push(
      '',
      `🏢 Weekdays (${wk.weekday_days}d): *${formatRupees(wk.weekday_total)}* (*${formatRupees(wk.weekday_avg_per_day)}/day*, ${wk.weekday_transactions} tx)`,
      `🎉 Weekends (${wk.weekend_days}d): *${formatRupees(wk.weekend_total)}* (*${formatRupees(wk.weekend_avg_per_day)}/day*, ${wk.weekend_transactions} tx)`
    );
    if (wk.weekday_avg_per_day > 0 && wk.weekend_days > 0) {
      const ratio = (wk.weekend_avg_per_day / wk.weekday_avg_per_day).toFixed(1);
      lines.push(`• Weekend/day is *${ratio}x* weekday/day.`);
    }
    return lines.join('\n');
  }

  if (mode === 'health') {
    lines.push('', `Status: ${getHealthBadge(analytics.spending_health.status)}`);
    if (analytics.budget_status?.overall) {
      const ob = analytics.budget_status.overall;
      lines.push(`• Monthly Budget: *${formatRupees(ob.spent)} / ${formatRupees(ob.budget)}* (*${ob.percent_used}%*)`);
    }
    if (analytics.spending_health.reasons?.length) {
      lines.push('', '*Why:*', ...analytics.spending_health.reasons.map((r) => `• ${r}`));
    }
    lines.push('', `_${analytics.spending_health.disclaimer}_`);
    return lines.join('\n');
  }

  if (mode === 'unusual') {
    if (analytics.unusual_expenses.length === 0) {
      lines.push('', '✅ No unusually large expenses detected compared with your recent history.');
      return lines.join('\n');
    }
    lines.push(
      '',
      '*Detected Outliers:*',
      ...analytics.unusual_expenses.map(
        (u) => `• *${formatRupees(u.amount)}* — ${u.category}${u.description ? ` (${u.description})` : ''} on ${u.expense_date}\n  _${u.reason}_`
      )
    );
    if (insights?.recommendations?.length) {
      lines.push('', '*Recommendations:*', ...insights.recommendations.slice(0, 2).map((r) => `• ${r}`));
    }
    return lines.join('\n');
  }

  if (mode === 'overview' || mode === 'category') {
    if (analytics.category_breakdown.length > 0 && !analytics.category_filter) {
      lines.push('', '*Top Categories:*', ...formatTopCategories(analytics.category_breakdown, 4));
    }
    if (analytics.highest_spending_day) {
      lines.push(
        `• Highest day: *${analytics.highest_spending_day.date}* (${formatRupees(analytics.highest_spending_day.total)})`
      );
    }
  }

  if (mode === 'trends' || mode === 'overview') {
    const cmpLine = formatComparisonLine(analytics.comparison);
    if (cmpLine) {
      lines.push('', '*Comparison:*', cmpLine);
    }
    if (mode === 'trends' && analytics.category_trends.length > 0) {
      const topMovers = analytics.category_trends.filter((t) => t.difference !== 0).slice(0, 4);
      if (topMovers.length > 0) {
        lines.push(
          '',
          '*Category Changes:*',
          ...topMovers.map((t) => {
            const sign = t.difference > 0 ? '+' : '-';
            const pct = t.percentage_change !== null ? ` (${sign}${Math.abs(t.percentage_change)}%)` : '';
            return `• *${t.category}*: ${sign}${formatRupees(Math.abs(t.difference))}${pct}`;
          })
        );
      }
    }
  }

  if (analytics.budget_status?.overall && (mode === 'overview' || mode === 'savings')) {
    const ob = analytics.budget_status.overall;
    const rem = ob.remaining < 0
      ? `Over by *${formatRupees(Math.abs(ob.remaining))}*`
      : `${formatRupees(ob.remaining)} left`;
    lines.push('', `🎯 *Budget:* ${formatRupees(ob.spent)} / ${formatRupees(ob.budget)} (*${ob.percent_used}%*, ${rem})`);
  }

  if (insights?.key_observations?.length && mode !== 'savings') {
    lines.push('', '*Key Observations:*', ...insights.key_observations.slice(0, 3).map((o) => `• ${o}`));
  }

  if (insights?.budget_warnings?.length) {
    lines.push('', '*Budget Warnings:*', ...insights.budget_warnings.slice(0, 2).map((w) => `⚠️ ${w}`));
  }

  if (insights?.savings_opportunities?.length && (mode === 'savings' || mode === 'overview' || mode === 'category')) {
    lines.push(
      '',
      '*Savings Ideas (Hypothetical Estimates):*',
      ...insights.savings_opportunities.slice(0, 3).map((s) => {
        const amt = s.hypothetical_monthly_saving
          ? ` (~${formatRupees(s.hypothetical_monthly_saving)} est.)`
          : '';
        return `• *${s.area}*${amt}: ${s.suggestion}`;
      })
    );
  }

  if (insights?.recommendations?.length) {
    lines.push('', '*Recommendations:*', ...insights.recommendations.slice(0, 3).map((r) => `• ${r}`));
  }

  if (mode === 'overview') {
    lines.push('', `Health: ${getHealthBadge(analytics.spending_health.status)}`);
  }

  if (insights?.source === 'deterministic' && mode !== 'weekend') {
    lines.push('', '_Summary generated from backend analytics._');
  }

  return lines.join('\n');
}

function formatBudgetAlerts(alerts) {
  if (!alerts || alerts.length === 0) {
    return '';
  }

  const lines = alerts.map((a) => {
    const scope = a.category ? `*${a.category}* budget` : '*overall monthly* budget';
    const icon = a.threshold >= 100 ? '🚨' : a.threshold >= 80 ? '⚠️' : '🔔';
    const statusText = a.remaining < 0
      ? `Exceeded by *${formatRupees(Math.abs(a.remaining))}*`
      : `Remaining: *${formatRupees(a.remaining)}*`;

    return `${icon} *Budget Alert (${a.threshold}%)*: You've used *${a.percent_used}%* of your ${scope} (${formatRupees(a.spent)} / ${formatRupees(a.budget)}). ${statusText}.`;
  });

  return `\n\n${lines.join('\n')}`;
}

async function handlePendingDeleteConfirmation(phoneNumber, messageText, db, reliability) {
  const pending = await reliability.getPendingDeletion(phoneNumber);
  if (!pending) {
    return null;
  }

  const normalized = messageText.trim().toLowerCase();

  if (CANCEL_WORDS.has(normalized)) {
    await reliability.clearPendingDeletion(phoneNumber);
    return '✅ Deletion cancelled. Your expense was kept.';
  }

  // Multi-match selection: user replies with a number (e.g. "1", "2")
  if (Array.isArray(pending.candidate_ids) && pending.candidate_ids.length > 0) {
    if (/^\d+$/.test(normalized)) {
      const idx = Number(normalized);
      if (idx >= 1 && idx <= pending.candidate_ids.length) {
        const chosenId = pending.candidate_ids[idx - 1];
        await reliability.clearPendingDeletion(phoneNumber);
        const deleted = await db.deleteExpenseById(phoneNumber, chosenId);
        if (!deleted) {
          return '⚠️ Could not find that expense anymore — it may have already been deleted.';
        }
        const label = deleted.description ? `${deleted.description} (${deleted.category})` : deleted.category;
        return `🗑️ *Expense Deleted*\nRemoved ${formatRupees(deleted.amount)} for *${label}* (${deleted.expense_date}).\n_Tip: Say "restore last deleted expense" anytime to recover it._`;
      }
      return `❓ Please reply with a number between *1* and *${pending.candidate_ids.length}*, or *NO* to cancel.`;
    }

    await reliability.clearPendingDeletion(phoneNumber);
    return null;
  }

  // Single-match confirmation: user replies YES
  if (CONFIRM_WORDS.has(normalized) && pending.expense_id) {
    await reliability.clearPendingDeletion(phoneNumber);
    const deleted = await db.deleteExpenseById(phoneNumber, pending.expense_id);
    if (!deleted) {
      return '⚠️ Could not find that expense anymore — it may have already been deleted.';
    }
    const label = deleted.description ? `${deleted.description} (${deleted.category})` : deleted.category;
    return `🗑️ *Expense Deleted*\nRemoved ${formatRupees(deleted.amount)} for *${label}* (${deleted.expense_date}).\n_Tip: Say "restore last deleted expense" anytime to recover it._`;
  }

  await reliability.clearPendingDeletion(phoneNumber);
  return null;
}

export async function processIncomingMessage(phoneNumber, messageText, deps = {}) {
  const ai = deps.geminiService || geminiService;
  const db = deps.expenseService || expenseService;
  const budgets = deps.budgetService || budgetService;
  const reliability = deps.reliabilityService || reliabilityService;
  const analyticsSvc = deps.analyticsService || analyticsService;
  const insightsSvc = deps.aiInsightsService || aiInsightsService;

  const confirmationReply = await handlePendingDeleteConfirmation(phoneNumber, messageText, db, reliability);
  if (confirmationReply !== null) {
    return confirmationReply;
  }

  if (/^\/?help$/i.test(messageText.trim())) {
    return getHelpMessage();
  }

  let parsed;
  try {
    parsed = await ai.parseExpenseMessage(messageText);
  } catch (err) {
    console.error('Gemini parsing error:', err.message);
    if (err.isRateLimit) {
      return '⏳ I am temporarily busy due to AI rate limits. Please try again in a minute.';
    }
    return '⚠️ Sorry, I had trouble understanding that right now. Send *help* to see examples.';
  }

  switch (parsed.intent) {
    case 'ADD_EXPENSE': {
      const itemsToSave = parsed.expenses.map((item) => ({
        amount: item.amount,
        category: item.category,
        description: item.description,
        expenseDate: item.expense_date,
      }));

      const { expenses: savedExpenses } = await db.addMultipleExpenses({
        phoneNumber,
        expenses: itemsToSave,
      });

      const summary = await db.getTotalSpending(phoneNumber);
      const touchedCategories = savedExpenses.map((e) => e.category).filter(Boolean);
      const alerts = await budgets.checkAndRecordBudgetAlerts(phoneNumber, touchedCategories);
      const alertText = formatBudgetAlerts(alerts);

      if (savedExpenses.length === 1) {
        const exp = savedExpenses[0];
        const label = exp.description ? `${exp.description} (${exp.category})` : exp.category;
        return [
          '✅ *Expense Saved*',
          `• ${formatRupees(exp.amount)} — *${label}* (${exp.expense_date})`,
          '',
          `📅 Today: *${formatRupees(summary?.today)}*`,
          `🗓️ This month: *${formatRupees(summary?.current_month)}*`,
        ].join('\n') + alertText;
      }

      const itemLines = savedExpenses.map((exp) => {
        const label = exp.description ? `${exp.description} (${exp.category})` : exp.category;
        return `• ${formatRupees(exp.amount)} — *${label}* (${exp.expense_date})`;
      });

      return [
        `✅ *${savedExpenses.length} Expenses Saved*`,
        ...itemLines,
        '',
        `📅 Today: *${formatRupees(summary?.today)}*`,
        `🗓️ This month: *${formatRupees(summary?.current_month)}*`,
      ].join('\n') + alertText;
    }

    case 'DAILY_SUMMARY': {
      const summary = await db.getTotalSpending(phoneNumber);
      if (!summary) {
        return '📭 You have not recorded any expenses yet.';
      }
      return `📅 *Today's Spending*\nTotal: *${formatRupees(summary.today)}*`;
    }

    case 'MONTHLY_SUMMARY': {
      const summary = await db.getTotalSpending(phoneNumber);
      if (!summary) {
        return '📭 You have not recorded any expenses yet.';
      }
      return `🗓️ *This Month's Spending*\nTotal: *${formatRupees(summary.current_month)}*`;
    }

    case 'TOTAL_SUMMARY': {
      const summary = await db.getTotalSpending(phoneNumber);
      if (!summary) {
        return '📭 You have not recorded any expenses yet.';
      }
      return [
        '💰 *Spending Summary*',
        `• Overall: *${formatRupees(summary.overall)}*`,
        `• This month: *${formatRupees(summary.current_month)}*`,
        `• Today: *${formatRupees(summary.today)}*`,
      ].join('\n');
    }

    case 'DATE_RANGE_SUMMARY': {
      const startDate = parsed.start_date || parsed.expense_date || null;
      const endDate = parsed.end_date || parsed.expense_date || null;
      const category = parsed.category || null;

      const summary = await db.getTotalSpending(phoneNumber, {
        startDate,
        endDate,
        category,
      });

      if (!summary) {
        return '📭 You have not recorded any expenses yet.';
      }

      const categoryLabel = category ? ` on *${category}*` : '';
      const rangeLabel = startDate && endDate
        ? ` (${startDate} to ${endDate})`
        : startDate
          ? ` (from ${startDate})`
          : '';

      return `📊 *Spending${categoryLabel}${rangeLabel}*\nTotal: *${formatRupees(summary.total)}*`;
    }

    case 'CATEGORY_SUMMARY': {
      const categories = await db.getCategoryWiseSpending(phoneNumber, {
        startDate: parsed.start_date || null,
        endDate: parsed.end_date || null,
        category: parsed.category || null,
      });

      if (!categories || categories.length === 0) {
        return '📭 No matching expenses found for that period.';
      }

      const lines = categories.map(
        (item) => `• *${item.category}*: ${formatRupees(item.total)}`
      );
      return ['📊 *Category-wise Spending*', ...lines].join('\n');
    }

    case 'LIST_EXPENSES': {
      const expenses = await db.getExpenses({
        phoneNumber,
        date: parsed.expense_date || null,
        startDate: parsed.start_date || null,
        endDate: parsed.end_date || null,
        category: parsed.category || null,
      });

      if (!expenses || expenses.length === 0) {
        return '📭 No matching expenses found.';
      }

      const recent = expenses.slice(0, 10);
      const lines = recent.map((item) => {
        const desc = item.description ? ` — ${item.description}` : '';
        return `• ${item.expense_date}: *${formatRupees(item.amount)}* (${item.category}${desc})`;
      });

      return ['🧾 *Expenses*', ...lines].join('\n');
    }

    case 'TOP_EXPENSES': {
      const limit = parsed.limit || 5;
      const topExpenses = await db.getTopExpenses({
        phoneNumber,
        limit,
        startDate: parsed.start_date || null,
        endDate: parsed.end_date || null,
      });

      if (!topExpenses || topExpenses.length === 0) {
        return '📭 You have not recorded any expenses yet.';
      }

      const lines = topExpenses.map((item, idx) => {
        const desc = item.description ? ` — ${item.description}` : '';
        return `${idx + 1}. *${formatRupees(item.amount)}* (${item.category}${desc}) • ${item.expense_date}`;
      });

      return [`🏆 *Top ${topExpenses.length} Largest Expenses*`, ...lines].join('\n');
    }

    case 'MONTH_COMPARISON': {
      const comparison = await db.getMonthComparison(phoneNumber);
      if (!comparison) {
        return '📭 You have not recorded any expenses yet.';
      }

      const diffAbs = formatRupees(Math.abs(comparison.difference));
      let trendLine = '• Same as last month';
      if (comparison.difference > 0) {
        const pct = comparison.percentage_change !== null ? ` (+${comparison.percentage_change}%)` : '';
        trendLine = `📈 *${diffAbs} more* than last month${pct}`;
      } else if (comparison.difference < 0) {
        const pct = comparison.percentage_change !== null ? ` (${comparison.percentage_change}%)` : '';
        trendLine = `📉 *${diffAbs} less* than last month${pct}`;
      }

      return [
        '📊 *Month-over-Month Comparison*',
        `• This month: *${formatRupees(comparison.current_month)}*`,
        `• Last month: *${formatRupees(comparison.previous_month)}*`,
        trendLine,
      ].join('\n');
    }

    case 'UPDATE_LAST_EXPENSE': {
      const result = await db.updateLastExpense(phoneNumber, {
        amount: parsed.amount,
        category: parsed.category,
        description: parsed.description,
        expenseDate: parsed.expense_date,
      });

      if (result.status === 'user_not_found' || result.status === 'no_expense_found') {
        return '📭 You do not have any recorded expenses to update.';
      }
      if (result.status === 'no_updates_provided') {
        return '❓ What would you like to change on your last expense? (e.g., _"Actually dinner was 400"_)';
      }

      const exp = result.expense;
      const label = exp.description ? `${exp.description} (${exp.category})` : exp.category;
      return `✏️ *Last Expense Updated*\n• ${formatRupees(exp.amount)} — *${label}* (${exp.expense_date})`;
    }

    case 'DELETE_LAST_EXPENSE': {
      const lastExpense = await db.getLastExpense(phoneNumber);
      if (!lastExpense) {
        return '📭 You do not have any recorded expenses to delete.';
      }

      await reliability.savePendingDeletion(phoneNumber, lastExpense.id, DELETE_CONFIRMATION_TTL_MS);

      const label = lastExpense.description
        ? `${lastExpense.description} (${lastExpense.category})`
        : lastExpense.category;

      return [
        '⚠️ *Confirm Deletion*',
        `Last expense: *${formatRupees(lastExpense.amount)}* — ${label} (${lastExpense.expense_date})`,
        '',
        'Reply *YES* to delete or *NO* to cancel.',
      ].join('\n');
    }

    case 'DELETE_EXPENSE': {
      const matches = await db.findExpensesForDeletion({
        phoneNumber,
        amount: parsed.amount,
        category: parsed.category,
        description: parsed.description,
        expenseDate: parsed.expense_date,
        limit: 5,
      });

      if (!matches || matches.length === 0) {
        return '📭 No matching active expense found to delete.';
      }

      if (matches.length === 1) {
        const match = matches[0];
        await reliability.savePendingDeletion(phoneNumber, match.id, DELETE_CONFIRMATION_TTL_MS);
        const label = match.description ? `${match.description} (${match.category})` : match.category;

        return [
          '⚠️ *Confirm Deletion*',
          `Found: *${formatRupees(match.amount)}* — ${label} (${match.expense_date})`,
          '',
          'Reply *YES* to delete or *NO* to cancel.',
        ].join('\n');
      }

      await reliability.savePendingDeletionCandidates(
        phoneNumber,
        matches.map((m) => m.id),
        DELETE_CONFIRMATION_TTL_MS
      );

      const lines = matches.map((item, idx) => {
        const label = item.description ? `${item.description} (${item.category})` : item.category;
        return `${idx + 1}. *${formatRupees(item.amount)}* — ${label} • ${item.expense_date}`;
      });

      return [
        `⚠️ *Multiple matching expenses found (${matches.length})*`,
        ...lines,
        '',
        `Reply with a number (*1–${matches.length}*) to delete that expense, or *NO* to cancel.`,
      ].join('\n');
    }

    case 'RESTORE_LAST_EXPENSE': {
      const result = await db.restoreLastDeletedExpense(phoneNumber);
      if (result.status !== 'restored') {
        return '📭 No deleted expenses found to recover.';
      }

      const exp = result.expense;
      const summary = await db.getTotalSpending(phoneNumber);
      const label = exp.description ? `${exp.description} (${exp.category})` : exp.category;

      return [
        '♻️ *Expense Restored*',
        `• ${formatRupees(exp.amount)} — *${label}* (${exp.expense_date})`,
        '',
        `📅 Today: *${formatRupees(summary?.today)}*`,
        `🗓️ This month: *${formatRupees(summary?.current_month)}*`,
      ].join('\n');
    }

    case 'SET_BUDGET': {
      const result = await budgets.setBudget({
        phoneNumber,
        category: parsed.category || null,
        amount: parsed.amount,
        month: parsed.month || null,
      });

      const scope = result.budget.category ? `*${result.budget.category}*` : '*Overall Monthly*';

      if (result.status === 'already_exists') {
        return `⚠️ A ${scope} budget of *${formatRupees(result.budget.amount)}* already exists for ${result.budget.month}.\nUse _"Update ${result.budget.category || 'monthly'} budget to ${parsed.amount}"_ to change it.`;
      }

      return `🎯 *Budget Set*\n• ${scope} (${result.budget.month}): *${formatRupees(result.budget.amount)}*`;
    }

    case 'UPDATE_BUDGET': {
      const result = await budgets.updateBudget({
        phoneNumber,
        category: parsed.category || null,
        amount: parsed.amount,
        month: parsed.month || null,
      });

      if (result.status === 'not_found') {
        const scope = parsed.category ? `*${parsed.category}*` : '*Overall Monthly*';
        return `📭 No ${scope} budget found for this month. Say _"Set ${parsed.category || 'monthly'} budget ${parsed.amount}"_ to create one.`;
      }

      const scope = result.budget.category ? `*${result.budget.category}*` : '*Overall Monthly*';
      return `✏️ *Budget Updated*\n• ${scope} (${result.budget.month}): *${formatRupees(result.budget.amount)}*`;
    }

    case 'GET_BUDGET_STATUS': {
      const status = await budgets.getBudgetStatus({
        phoneNumber,
        category: parsed.category || null,
        month: parsed.month || null,
      });

      if (!status) {
        const scope = parsed.category ? `*${parsed.category}*` : '*Overall Monthly*';
        return `📭 No ${scope} budget set for this month yet.`;
      }

      const scope = status.category ? `${status.category} Budget` : 'Overall Monthly Budget';
      const remainingText = status.remaining < 0
        ? `🚨 Over budget by *${formatRupees(Math.abs(status.remaining))}*`
        : `• Remaining: *${formatRupees(status.remaining)}*`;

      return [
        `🎯 *${scope} (${status.month})*`,
        `• Budget: *${formatRupees(status.budget)}*`,
        `• Spent: *${formatRupees(status.spent)}* (*${status.percent_used}%*)`,
        remainingText,
      ].join('\n');
    }

    case 'LIST_BUDGETS': {
      const list = await budgets.listBudgets({
        phoneNumber,
        month: parsed.month || null,
      });

      if (!list || list.length === 0) {
        return '📭 You have not set any budgets for this month yet. Try _"Set monthly budget 15000"_.';
      }

      const lines = list.map((b) => {
        const name = b.category || 'Overall Monthly';
        const rem = b.remaining < 0
          ? `Over by ${formatRupees(Math.abs(b.remaining))}`
          : `${formatRupees(b.remaining)} left`;
        return `• *${name}*: ${formatRupees(b.spent)} / ${formatRupees(b.budget)} (*${b.percent_used}%*, ${rem})`;
      });

      return [`🎯 *Your Budgets (${list[0].month})*`, ...lines].join('\n');
    }

    case 'DELETE_BUDGET': {
      const deleted = await budgets.deleteBudget({
        phoneNumber,
        category: parsed.category || null,
        month: parsed.month || null,
      });

      if (!deleted) {
        return '📭 No matching budget found to delete for this month.';
      }

      const scope = deleted.category ? `*${deleted.category}*` : '*Overall Monthly*';
      return `🗑️ *Budget Deleted*\nRemoved ${scope} budget (${formatRupees(deleted.amount)}) for ${deleted.month}.`;
    }

    case 'DAILY_SPENDING_ALLOWANCE': {
      const status = await budgets.getBudgetStatus({
        phoneNumber,
        category: parsed.category || null,
        month: parsed.month || null,
      });

      if (!status) {
        const scope = parsed.category ? `*${parsed.category}*` : '*Overall Monthly*';
        return `📭 No ${scope} budget set for this month. Set one first (e.g. _"Set monthly budget 15000"_).`;
      }

      const scope = status.category ? `*${status.category}*` : '*overall*';
      if (status.remaining <= 0) {
        return `🚨 You have already exceeded your ${scope} budget for ${status.month} by *${formatRupees(Math.abs(status.remaining))}*.`;
      }

      return [
        '💡 *Daily Spending Allowance*',
        `• Remaining ${scope} budget: *${formatRupees(status.remaining)}*`,
        `• Days left in month (including today): *${status.days_remaining}*`,
        `• You can spend up to *${formatRupees(status.daily_allowance)}/day*`,
      ].join('\n');
    }

    case 'SPENDING_FORECAST': {
      const forecast = await budgets.getSpendingForecast(phoneNumber);
      if (!forecast) {
        return '📭 You have not recorded any expenses yet.';
      }

      const lines = [
        `🔮 *Estimated Month-End Forecast (${forecast.month})*`,
        `• Spent so far (${forecast.days_elapsed} days): *${formatRupees(forecast.spent_so_far)}*`,
        `• Average daily spend: *${formatRupees(forecast.average_daily_spend)}/day*`,
        `• *Estimated* month-end total (${forecast.days_in_month} days): *${formatRupees(forecast.estimated_month_end)}*`,
      ];

      if (forecast.overall_budget !== null) {
        const diff = forecast.overall_budget - forecast.estimated_month_end;
        lines.push(
          diff >= 0
            ? `✅ On track to stay *${formatRupees(diff)}* under your ${formatRupees(forecast.overall_budget)} budget.`
            : `⚠️ Projected to exceed your ${formatRupees(forecast.overall_budget)} budget by *${formatRupees(Math.abs(diff))}*.`
        );
      }

      lines.push('', '_Note: This is an estimate based on your average daily spending so far._');
      return lines.join('\n');
    }

    case 'ANALYZE_SPENDING':
    case 'SPENDING_TRENDS':
    case 'UNUSUAL_EXPENSES':
    case 'SAVINGS_SUGGESTIONS':
    case 'SPENDING_HEALTH':
    case 'WEEKEND_ANALYSIS':
    case 'CATEGORY_ANALYSIS': {
      const modeMap = {
        ANALYZE_SPENDING: 'overview',
        SPENDING_TRENDS: 'trends',
        UNUSUAL_EXPENSES: 'unusual',
        SAVINGS_SUGGESTIONS: 'savings',
        SPENDING_HEALTH: 'health',
        WEEKEND_ANALYSIS: 'weekend',
        CATEGORY_ANALYSIS: 'category',
      };
      const mode = modeMap[parsed.intent];

      const analytics = await analyticsSvc.getSpendingAnalytics(phoneNumber, {
        period: parsed.period || (parsed.start_date && parsed.end_date ? 'custom' : 'this_month'),
        startDate: parsed.start_date || null,
        endDate: parsed.end_date || null,
        category: parsed.category || null,
      });

      // Minimize Gemini calls: deterministic-only modes and empty histories skip AI insights
      const needsAi =
        analytics.transaction_count > 0 &&
        mode !== 'weekend' &&
        mode !== 'health';

      const insights = needsAi
        ? await insightsSvc.generateSpendingInsights(analytics, { focus: mode })
        : analyticsSvc.buildDeterministicInsights(analytics);

      return formatAnalyticsReport(analytics, insights, mode);
    }

    case 'HELP':
      return getHelpMessage();

    case 'GENERAL_CHAT':
    case 'CLARIFICATION_REQUIRED':
    default:
      return (
        parsed.reply_message ||
        'Send an expense like _"Spent 350 on dinner"_ or type *help* to see all commands.'
      );
  }
}

export default {
  processIncomingMessage,
  getHelpMessage,
};
