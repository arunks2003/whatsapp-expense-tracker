import './setupEnv.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import app from '../src/app.js';
import analyticsService from '../src/services/analyticsService.js';
import aiInsightsService from '../src/services/aiInsightsService.js';
import expenseBotService from '../src/services/expenseBotService.js';
import {
  getEquivalentPreviousPeriod,
  resolvePeriodRange,
} from '../src/utils/dateUtils.js';

describe('analyticsService deterministic calculations', () => {
  it('handles empty expense history cleanly with INSUFFICIENT_DATA', () => {
    const now = new Date('2026-12-22T06:00:00.000Z');
    const range = resolvePeriodRange({ period: 'this_month' }, now);
    const comparisonRange = getEquivalentPreviousPeriod(range, now);

    const analytics = analyticsService.computeAnalyticsFromData({
      periodExpenses: [],
      previousExpenses: [],
      historicalExpenses: [],
      currentMonthExpenses: [],
      budgets: [],
      range,
      comparisonRange,
      now,
    });

    assert.equal(analytics.total_spending, 0);
    assert.equal(analytics.transaction_count, 0);
    assert.equal(analytics.average_daily_spending, 0);
    assert.equal(analytics.average_transaction_amount, 0);
    assert.equal(analytics.highest_spending_day, null);
    assert.equal(analytics.lowest_spending_day, null);
    assert.equal(analytics.spending_health.status, 'INSUFFICIENT_DATA');
  });

  it('handles a single expense with INSUFFICIENT_DATA when no budget/history exists', () => {
    const now = new Date('2026-12-10T06:00:00.000Z');
    const range = resolvePeriodRange({ period: 'this_month' }, now);
    const comparisonRange = getEquivalentPreviousPeriod(range, now);

    const analytics = analyticsService.computeAnalyticsFromData({
      periodExpenses: [
        { id: '1', amount: 350, category: 'Food', description: 'Dinner', expense_date: '2026-12-10' },
      ],
      previousExpenses: [],
      historicalExpenses: [],
      currentMonthExpenses: [
        { id: '1', amount: 350, category: 'Food', description: 'Dinner', expense_date: '2026-12-10' },
      ],
      budgets: [],
      range,
      comparisonRange,
      now,
    });

    assert.equal(analytics.total_spending, 350);
    assert.equal(analytics.transaction_count, 1);
    assert.equal(analytics.average_daily_spending, 35);
    assert.equal(analytics.average_transaction_amount, 350);
    assert.equal(analytics.category_breakdown[0].percentage, 100);
    assert.equal(analytics.spending_health.status, 'INSUFFICIENT_DATA');
  });

  it('calculates multiple categories, percentages, frequencies, and top 5 expenses', () => {
    const now = new Date('2026-12-20T06:00:00.000Z');
    const range = resolvePeriodRange({ period: 'this_month' }, now);
    const comparisonRange = getEquivalentPreviousPeriod(range, now);

    const expenses = [
      { id: '1', amount: 500, category: 'Food', description: 'Dinner', expense_date: '2026-12-18' },
      { id: '2', amount: 250, category: 'Food', description: 'Lunch', expense_date: '2026-12-19' },
      { id: '3', amount: 250, category: 'Transport', description: 'Cab', expense_date: '2026-12-19' },
      { id: '4', amount: 1000, category: 'Shopping', description: 'Shoes', expense_date: '2026-12-20' },
      { id: '5', amount: 100, category: 'Food', description: 'Coffee', expense_date: '2026-12-20' },
      { id: '6', amount: 400, category: 'Bills', description: 'Internet', expense_date: '2026-12-15' },
    ];

    const analytics = analyticsService.computeAnalyticsFromData({
      periodExpenses: expenses,
      previousExpenses: [],
      historicalExpenses: [],
      currentMonthExpenses: expenses,
      budgets: [],
      range,
      comparisonRange,
      now,
    });

    assert.equal(analytics.total_spending, 2500);
    assert.equal(analytics.top_expenses.length, 5);
    assert.equal(analytics.top_expenses[0].amount, 1000);
    assert.equal(analytics.category_breakdown[0].category, 'Shopping');
    assert.equal(analytics.category_breakdown[0].percentage, 40);
    assert.equal(analytics.transaction_frequency_by_category.Food, 3);
    assert.equal(analytics.most_frequent_categories[0].category, 'Food');
    assert.equal(analytics.highest_spending_day.date, '2026-12-20');
    assert.equal(analytics.highest_spending_day.total, 1100);
    assert.equal(analytics.lowest_spending_day.date, '2026-12-15');
  });

  it('computes fair partial-month equivalent comparison and clamps shorter previous months', () => {
    // March 31, 2027 IST vs Feb 2027 (28 days)
    const mar31 = new Date('2027-03-31T06:00:00.000Z');
    const marRange = resolvePeriodRange({ period: 'this_month' }, mar31);
    const febEq = getEquivalentPreviousPeriod(marRange, mar31);
    assert.equal(febEq.startDate, '2027-02-01');
    assert.equal(febEq.endDate, '2027-02-28');
    assert.equal(febEq.daysInRange, 28);

    // Partial month: Dec 1-15 vs Nov 1-15
    const dec15 = new Date('2026-12-15T06:00:00.000Z');
    const decRange = resolvePeriodRange({ period: 'this_month' }, dec15);
    const novEq = getEquivalentPreviousPeriod(decRange, dec15);
    assert.equal(novEq.startDate, '2026-11-01');
    assert.equal(novEq.endDate, '2026-11-15');
    assert.equal(novEq.isPartialMonth, true);

    const analytics = analyticsService.computeAnalyticsFromData({
      periodExpenses: [
        { id: '1', amount: 1500, category: 'Food', expense_date: '2026-12-10' },
        { id: '2', amount: 500, category: 'Transport', expense_date: '2026-12-12' },
      ],
      previousExpenses: [
        { id: 'p1', amount: 1000, category: 'Food', expense_date: '2026-11-10' },
      ],
      historicalExpenses: [],
      currentMonthExpenses: [
        { id: '1', amount: 1500, category: 'Food', expense_date: '2026-12-10' },
        { id: '2', amount: 500, category: 'Transport', expense_date: '2026-12-12' },
      ],
      budgets: [],
      range: decRange,
      comparisonRange: novEq,
      now: dec15,
    });

    assert.equal(analytics.comparison.is_partial_month, true);
    assert.equal(analytics.comparison.difference, 1000);
    assert.equal(analytics.comparison.percentage_change, 100);
  });

  it('calculates weekday vs weekend spending and per-day averages accurately', () => {
    // 2026-12-14 (Mon) to 2026-12-20 (Sun): 5 weekdays, 2 weekend days
    const now = new Date('2026-12-20T06:00:00.000Z');
    const range = resolvePeriodRange(
      { startDate: '2026-12-14', endDate: '2026-12-20' },
      now
    );
    const comparisonRange = getEquivalentPreviousPeriod(range, now);

    const expenses = [
      { id: '1', amount: 500, category: 'Food', expense_date: '2026-12-14' }, // Mon
      { id: '2', amount: 500, category: 'Food', expense_date: '2026-12-16' }, // Wed
      { id: '3', amount: 1000, category: 'Food', expense_date: '2026-12-19' }, // Sat
      { id: '4', amount: 600, category: 'Transport', expense_date: '2026-12-20' }, // Sun
    ];

    const analytics = analyticsService.computeAnalyticsFromData({
      periodExpenses: expenses,
      previousExpenses: [],
      historicalExpenses: [],
      currentMonthExpenses: expenses,
      budgets: [],
      range,
      comparisonRange,
      now,
    });

    assert.equal(analytics.weekday_vs_weekend.weekday_days, 5);
    assert.equal(analytics.weekday_vs_weekend.weekday_total, 1000);
    assert.equal(analytics.weekday_vs_weekend.weekday_avg_per_day, 200);
    assert.equal(analytics.weekday_vs_weekend.weekend_days, 2);
    assert.equal(analytics.weekday_vs_weekend.weekend_total, 1600);
    assert.equal(analytics.weekday_vs_weekend.weekend_avg_per_day, 800);
  });

  it('detects unusual expenses and recurring monthly patterns', () => {
    const now = new Date('2026-12-20T06:00:00.000Z');
    const range = resolvePeriodRange({ period: 'this_month' }, now);
    const comparisonRange = getEquivalentPreviousPeriod(range, now);

    const historical = [
      { id: 'h1', amount: 300, category: 'Food', description: 'Dinner', expense_date: '2026-11-05' },
      { id: 'h2', amount: 280, category: 'Food', description: 'Lunch', expense_date: '2026-11-12' },
      { id: 'h3', amount: 320, category: 'Food', description: 'Dinner', expense_date: '2026-11-19' },
      { id: 'h4', amount: 310, category: 'Food', description: 'Lunch', expense_date: '2026-11-26' },
      { id: 'h5', amount: 649, category: 'Entertainment', description: 'Netflix', expense_date: '2026-11-01' },
      { id: 'h6', amount: 649, category: 'Entertainment', description: 'Netflix', expense_date: '2026-10-01' },
    ];

    const period = [
      { id: 'c1', amount: 2500, category: 'Food', description: 'Party Dinner', expense_date: '2026-12-18' },
      { id: 'c2', amount: 649, category: 'Entertainment', description: 'Netflix', expense_date: '2026-12-01' },
    ];

    const analytics = analyticsService.computeAnalyticsFromData({
      periodExpenses: period,
      previousExpenses: historical.filter((e) => e.expense_date >= '2026-11-01' && e.expense_date <= '2026-11-20'),
      historicalExpenses: historical,
      currentMonthExpenses: period,
      budgets: [],
      range,
      comparisonRange,
      now,
    });

    assert.equal(analytics.unusual_expenses.length, 1);
    assert.equal(analytics.unusual_expenses[0].amount, 2500);
    assert.equal(analytics.recurring_patterns.length, 1);
    assert.equal(analytics.recurring_patterns[0].label, 'Netflix');
    assert.equal(analytics.recurring_patterns[0].cadence, 'monthly');
  });

  it('flags OVER_BUDGET and calculates month-end forecast accurately', () => {
    const now = new Date('2026-12-10T06:00:00.000Z');
    const range = resolvePeriodRange({ period: 'this_month' }, now);
    const comparisonRange = getEquivalentPreviousPeriod(range, now);

    const expenses = [
      { id: '1', amount: 6000, category: 'Shopping', expense_date: '2026-12-05' },
      { id: '2', amount: 5000, category: 'Food', expense_date: '2026-12-09' },
    ];

    const analytics = analyticsService.computeAnalyticsFromData({
      periodExpenses: expenses,
      previousExpenses: [],
      historicalExpenses: [],
      currentMonthExpenses: expenses,
      budgets: [{ category: null, month: '2026-12', amount: 10000 }],
      range,
      comparisonRange,
      now,
    });

    assert.equal(analytics.budget_status.overall.percent_used, 110);
    assert.equal(analytics.spending_health.status, 'OVER_BUDGET');
    assert.equal(analytics.forecast.average_daily_spend, 1100);
    assert.equal(analytics.forecast.estimated_month_end, 34100); // 1100 * 31
    assert.equal(analytics.forecast.is_estimate, true);
  });

  it('handles Asia/Kolkata month-boundary rollover correctly', () => {
    // 2026-12-31 19:00:00 UTC is 2027-01-01 00:30:00 IST
    const newYearIst = new Date('2026-12-31T19:00:00.000Z');
    const range = resolvePeriodRange({ period: 'this_month' }, newYearIst);
    assert.equal(range.startDate, '2027-01-01');
    assert.equal(range.endDate, '2027-01-01');
    assert.equal(range.daysInRange, 1);

    const prev = getEquivalentPreviousPeriod(range, newYearIst);
    assert.equal(prev.startDate, '2026-12-01');
    assert.equal(prev.endDate, '2026-12-01');
  });
});

describe('aiInsightsService validation & fallback', () => {
  const sampleAnalytics = {
    range: { period: 'this_month', label: 'This Month (so far)', start_date: '2026-12-01', end_date: '2026-12-20', days_in_range: 20 },
    total_spending: 2000,
    transaction_count: 5,
    average_daily_spending: 100,
    average_transaction_amount: 400,
    category_breakdown: [
      { category: 'Food', total: 1200, percentage: 60, transaction_count: 3 },
      { category: 'Transport', total: 800, percentage: 40, transaction_count: 2 },
    ],
    weekday_vs_weekend: { weekday_days: 14, weekday_avg_per_day: 80, weekend_days: 6, weekend_avg_per_day: 146.67 },
    comparison: { label: 'Previous month equivalent', percentage_change: 20 },
    budget_status: { overall: null, categories: [] },
    unusual_expenses: [],
    small_frequent_expenses: [],
    spending_health: { status: 'MODERATE', reasons: ['Spending is up 20%.'], disclaimer: analyticsService.HEALTH_DISCLAIMER },
  };

  it('blocks hallucinated health status, invented categories, and unrealistic savings amounts', () => {
    const validated = aiInsightsService.validateInsightsOutput(
      {
        overall_summary: 'You spent ₹2,000 this month.',
        spending_health: 'HEALTHY', // Tries to override backend MODERATE
        key_observations: ['Food is your largest category.'],
        unusual_expenses: ['Invented ₹99999 yacht expense'], // Backend has 0 unusual
        budget_warnings: ['Invented budget warning'], // Backend has no budgets
        savings_opportunities: [
          { area: 'Food', suggestion: 'Cook more', hypothetical_monthly_saving: 50000 }, // > ₹1,200 cap
          { area: 'Crypto', suggestion: 'Sell coins', hypothetical_monthly_saving: 100 }, // Non-existent category
          { area: 'Transport', suggestion: 'Use metro', hypothetical_monthly_saving: 200 }, // Valid
        ],
        recommendations: ['Track daily lunch expenses.'],
      },
      sampleAnalytics
    );

    assert.equal(validated.source, 'gemini');
    assert.equal(validated.spending_health, 'MODERATE'); // Enforced backend status
    assert.equal(validated.unusual_expenses.length, 0);
    assert.equal(validated.budget_warnings.length, 0);
    assert.equal(validated.savings_opportunities.length, 2);
    assert.equal(validated.savings_opportunities[0].hypothetical_monthly_saving, null); // Invalid amount stripped
    assert.equal(validated.savings_opportunities[1].area, 'Transport');
    assert.equal(validated.savings_opportunities[1].hypothetical_monthly_saving, 200);
    assert.equal(validated.savings_opportunities[1].is_hypothetical_estimate, true);
  });

  it('falls back to deterministic insights on malformed Gemini JSON or API failure', async () => {
    const malformedClient = {
      models: { generateContent: async () => ({ text: '{bad json' }) },
    };
    const res1 = await aiInsightsService.generateSpendingInsights(sampleAnalytics, { client: malformedClient });
    assert.equal(res1.source, 'deterministic');
    assert.equal(res1.spending_health, 'MODERATE');

    const failingClient = {
      models: {
        generateContent: async () => {
          const err = new Error('429 RESOURCE_EXHAUSTED');
          err.status = 429;
          throw err;
        },
      },
    };
    const res2 = await aiInsightsService.generateSpendingInsights(sampleAnalytics, { client: failingClient });
    assert.equal(res2.source, 'deterministic');
    assert.match(res2.overall_summary, /₹2,000/);
  });
});

describe('Analytics bot integration & REST auth', () => {
  it('routes ANALYZE_SPENDING and formats clean WhatsApp output', async () => {
    const mockAnalytics = {
      range: { period: 'this_month', label: 'This Month (so far)', start_date: '2026-12-01', end_date: '2026-12-20', days_in_range: 20 },
      category_filter: null,
      total_spending: 2500,
      transaction_count: 4,
      average_daily_spending: 125,
      average_transaction_amount: 625,
      highest_spending_day: { date: '2026-12-18', total: 1000 },
      category_breakdown: [{ category: 'Food', total: 1500, percentage: 60, transaction_count: 2 }],
      category_trends: [],
      comparison: { previous_start_date: '2026-11-01', previous_end_date: '2026-11-20', previous_total: 2000, difference: 500, percentage_change: 25, is_partial_month: true },
      budget_status: { overall: { budget: 10000, spent: 2500, remaining: 7500, percent_used: 25 }, categories: [] },
      unusual_expenses: [],
      spending_health: { status: 'MODERATE', reasons: ['Spending is up 25%.'], disclaimer: analyticsService.HEALTH_DISCLAIMER },
    };

    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'Analyze my spending this month',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: { parseExpenseMessage: async () => ({ intent: 'ANALYZE_SPENDING', period: 'this_month' }) },
        analyticsService: {
          getSpendingAnalytics: async () => mockAnalytics,
          buildDeterministicInsights: analyticsService.buildDeterministicInsights,
        },
        aiInsightsService: {
          generateSpendingInsights: async () => ({
            source: 'gemini',
            key_observations: ['Food accounts for 60% of spending.'],
            budget_warnings: [],
            savings_opportunities: [{ area: 'Food', suggestion: 'Meal prep twice a week.', hypothetical_monthly_saving: 300, is_hypothetical_estimate: true }],
            recommendations: ['Track weekday lunches.'],
          }),
        },
      }
    );

    assert.match(reply, /Spending Analysis/);
    assert.match(reply, /₹2,500/);
    assert.match(reply, /equivalent elapsed days/);
    assert.match(reply, /MODERATE/);
    assert.match(reply, /Hypothetical Estimates/);
  });

  it('skips Gemini AI call for WEEKEND_ANALYSIS', async () => {
    let aiCalled = false;
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'How much do I spend on weekends?',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: { parseExpenseMessage: async () => ({ intent: 'WEEKEND_ANALYSIS', period: 'this_month' }) },
        analyticsService: {
          getSpendingAnalytics: async () => ({
            range: { label: 'This Month (so far)', start_date: '2026-12-01', end_date: '2026-12-20' },
            total_spending: 2600,
            transaction_count: 4,
            average_daily_spending: 130,
            average_transaction_amount: 650,
            weekday_vs_weekend: { weekday_days: 14, weekday_total: 1000, weekday_avg_per_day: 71.43, weekday_transactions: 2, weekend_days: 6, weekend_total: 1600, weekend_avg_per_day: 266.67, weekend_transactions: 2 },
            spending_health: { status: 'HEALTHY', reasons: [], disclaimer: analyticsService.HEALTH_DISCLAIMER },
          }),
          buildDeterministicInsights: analyticsService.buildDeterministicInsights,
        },
        aiInsightsService: {
          generateSpendingInsights: async () => {
            aiCalled = true;
            return {};
          },
        },
      }
    );

    assert.equal(aiCalled, false);
    assert.match(reply, /Weekday vs Weekend Spending/);
    assert.match(reply, /₹266\.67\/day/);
  });

  it('protects /api/analytics with x-api-key', async () => {
    const res = await request(app).get('/api/analytics?phone_number=919839800903');
    assert.equal(res.status, 401);
  });
});
