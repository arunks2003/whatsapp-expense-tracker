import './setupEnv.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import geminiService from '../src/services/gemini.service.js';
import expenseBotService from '../src/services/expenseBotService.js';
import budgetService from '../src/services/budgetService.js';

describe('gemini.service validation & helpers', () => {
  it('computes today and yesterday in Asia/Kolkata timezone', () => {
    const utcEvening = new Date('2026-12-19T20:00:00.000Z');
    const { today, yesterday } = geminiService.getKolkataDates(utcEvening);
    assert.equal(today, '2026-12-20');
    assert.equal(yesterday, '2026-12-19');
  });

  it('rejects ADD_EXPENSE without a valid amount and asks for clarification', () => {
    const result = geminiService.validateParsedResult(
      {
        intent: 'ADD_EXPENSE',
        expenses: [{ amount: null, category: 'Food', description: 'Dinner' }],
      },
      '2026-12-19'
    );

    assert.equal(result.intent, 'CLARIFICATION_REQUIRED');
    assert.equal(result.expenses.length, 0);
    assert.match(result.reply_message, /amount/i);
  });

  it('prevents partial saves when one item in a multi-expense message has no amount', () => {
    const result = geminiService.validateParsedResult(
      {
        intent: 'ADD_EXPENSE',
        expenses: [
          { amount: 350, category: 'Food', description: 'Dinner' },
          { amount: null, category: 'Transport', description: 'Metro' },
        ],
      },
      '2026-12-19'
    );

    assert.equal(result.intent, 'CLARIFICATION_REQUIRED');
    assert.equal(result.expenses.length, 0);
  });

  it('defaults expense_date to today for valid multi-expense ADD_EXPENSE', () => {
    const result = geminiService.validateParsedResult(
      {
        intent: 'ADD_EXPENSE',
        expenses: [
          { amount: 350, category: 'Food', description: 'Dinner', expense_date: null },
          { amount: 120, category: 'Transport', description: 'Metro', expense_date: null },
        ],
      },
      '2026-12-19'
    );

    assert.equal(result.intent, 'ADD_EXPENSE');
    assert.equal(result.expenses.length, 2);
    assert.equal(result.expenses[0].expense_date, '2026-12-19');
    assert.equal(result.expenses[1].expense_date, '2026-12-19');
  });

  it('asks for clarification when UPDATE_LAST_EXPENSE has no fields to update', () => {
    const result = geminiService.validateParsedResult(
      {
        intent: 'UPDATE_LAST_EXPENSE',
        amount: null,
        category: null,
        description: null,
        expense_date: null,
      },
      '2026-12-19'
    );

    assert.equal(result.intent, 'CLARIFICATION_REQUIRED');
    assert.match(result.reply_message, /update/i);
  });

  it('handles Gemini rate limit errors gracefully', async () => {
    const mockClient = {
      models: {
        generateContent: async () => {
          const err = new Error('429 RESOURCE_EXHAUSTED');
          err.status = 429;
          throw err;
        },
      },
    };

    await assert.rejects(
      () => geminiService.parseExpenseMessage('Spent 100 on tea', mockClient),
      (err) => err.isRateLimit === true
    );
  });
});

describe('expenseBotService Milestone 7 intents', () => {
  it('saves multiple expenses atomically and returns formatted summary', async () => {
    let batchCalledWith = null;

    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'Spent 350 on dinner and 120 on metro',
      {
        reliabilityService: {
          getPendingDeletion: async () => null,
        },
        geminiService: {
          parseExpenseMessage: async () => ({
            intent: 'ADD_EXPENSE',
            expenses: [
              { amount: 350, category: 'Food', description: 'Dinner', expense_date: '2026-12-19' },
              { amount: 120, category: 'Transport', description: 'Metro', expense_date: '2026-12-19' },
            ],
          }),
        },
        expenseService: {
          addMultipleExpenses: async (payload) => {
            batchCalledWith = payload;
            return {
              expenses: payload.expenses.map((e) => ({
                amount: e.amount,
                category: e.category,
                description: e.description,
                expense_date: e.expenseDate,
              })),
            };
          },
          getTotalSpending: async () => ({ today: 470, current_month: 1880, overall: 1880 }),
        },
        budgetService: {
          checkAndRecordBudgetAlerts: async () => [
            { category: 'Food', threshold: 80, budget: 2000, spent: 1650, remaining: 350, percent_used: 82.5 },
          ],
        },
      }
    );

    assert.equal(batchCalledWith.expenses.length, 2);
    assert.match(reply, /2 Expenses Saved/);
    assert.match(reply, /₹350/);
    assert.match(reply, /₹120/);
    assert.match(reply, /Today: \*₹470\*/);
    assert.match(reply, /Budget Alert \(80%\)/);
  });

  it('handles DATE_RANGE_SUMMARY with category filter', async () => {
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'How much did I spend on Food last week?',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: {
          parseExpenseMessage: async () => ({
            intent: 'DATE_RANGE_SUMMARY',
            start_date: '2026-12-12',
            end_date: '2026-12-19',
            category: 'Food',
          }),
        },
        expenseService: {
          getTotalSpending: async () => ({ total: 950 }),
        },
      }
    );

    assert.match(reply, /Food/);
    assert.match(reply, /₹950/);
  });

  it('handles MONTH_COMPARISON', async () => {
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'Compare this month with last month',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: {
          parseExpenseMessage: async () => ({ intent: 'MONTH_COMPARISON' }),
        },
        expenseService: {
          getMonthComparison: async () => ({
            current_month: 2000,
            previous_month: 1500,
            difference: 500,
            percentage_change: 33.3,
          }),
        },
      }
    );

    assert.match(reply, /₹2,000/);
    assert.match(reply, /₹1,500/);
    assert.match(reply, /₹500 more/);
  });

  it('handles TOP_EXPENSES', async () => {
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'Show top 2 expenses',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: {
          parseExpenseMessage: async () => ({ intent: 'TOP_EXPENSES', limit: 2 }),
        },
        expenseService: {
          getTopExpenses: async () => [
            { amount: 1200, category: 'Shopping', description: 'Shoes', expense_date: '2026-12-18' },
            { amount: 350, category: 'Food', description: 'Dinner', expense_date: '2026-12-19' },
          ],
        },
      }
    );

    assert.match(reply, /Top 2 Largest Expenses/);
    assert.match(reply, /₹1,200/);
    assert.match(reply, /Shoes/);
  });

  it('updates last expense for UPDATE_LAST_EXPENSE', async () => {
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'Actually dinner was 400',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: {
          parseExpenseMessage: async () => ({
            intent: 'UPDATE_LAST_EXPENSE',
            amount: 400,
            category: null,
            description: null,
            expense_date: null,
          }),
        },
        expenseService: {
          updateLastExpense: async () => ({
            status: 'updated',
            expense: { amount: 400, category: 'Food', description: 'Dinner', expense_date: '2026-12-19' },
          }),
        },
      }
    );

    assert.match(reply, /Last Expense Updated/);
    assert.match(reply, /₹400/);
  });

  it('requires explicit YES confirmation before deleting last expense', async () => {
    let deletedId = null;
    let storedPending = null;

    const mockDeps = {
      reliabilityService: {
        getPendingDeletion: async () => storedPending,
        savePendingDeletion: async (phone, expenseId) => {
          storedPending = { phone_number: phone, expense_id: expenseId };
        },
        clearPendingDeletion: async () => {
          storedPending = null;
        },
      },
      geminiService: {
        parseExpenseMessage: async () => ({ intent: 'DELETE_LAST_EXPENSE' }),
      },
      expenseService: {
        getLastExpense: async () => ({
          id: 'exp-123',
          amount: 350,
          category: 'Food',
          description: 'Dinner',
          expense_date: '2026-12-19',
        }),
        deleteExpenseById: async (_phone, id) => {
          deletedId = id;
          return {
            id,
            amount: 350,
            category: 'Food',
            description: 'Dinner',
            expense_date: '2026-12-19',
          };
        },
      },
    };

    const promptReply = await expenseBotService.processIncomingMessage('919839800903', 'Delete last expense', mockDeps);
    assert.equal(deletedId, null);
    assert.match(promptReply, /Reply \*YES\* to delete/i);

    const confirmReply = await expenseBotService.processIncomingMessage('919839800903', 'YES', mockDeps);
    assert.equal(deletedId, 'exp-123');
    assert.match(confirmReply, /Expense Deleted/);
  });

  it('returns help text for help command', async () => {
    const reply = await expenseBotService.processIncomingMessage('919839800903', 'help', {
      reliabilityService: { getPendingDeletion: async () => null },
    });
    assert.match(reply, /WhatsApp Expense Tracker — Help/);
    assert.match(reply, /Budgets & Forecasts/);
    assert.match(reply, /Restore last deleted expense/);
  });

  it('restores the most recently soft-deleted expense for RESTORE_LAST_EXPENSE', async () => {
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'Restore last deleted expense',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: {
          parseExpenseMessage: async () => ({ intent: 'RESTORE_LAST_EXPENSE' }),
        },
        expenseService: {
          restoreLastDeletedExpense: async () => ({
            status: 'restored',
            expense: {
              amount: 350,
              category: 'Food',
              description: 'Dinner',
              expense_date: '2026-12-19',
            },
          }),
          getTotalSpending: async () => ({ today: 350, current_month: 1410, overall: 1410 }),
        },
      }
    );

    assert.match(reply, /Expense Restored/);
    assert.match(reply, /₹350/);
    assert.match(reply, /Today: \*₹350\*/);
  });

  it('replies cleanly when there are no deleted expenses to restore', async () => {
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'Recover deleted expense',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: {
          parseExpenseMessage: async () => ({ intent: 'RESTORE_LAST_EXPENSE' }),
        },
        expenseService: {
          restoreLastDeletedExpense: async () => ({ status: 'no_deleted_expense' }),
        },
      }
    );

    assert.match(reply, /No deleted expenses found/i);
  });

  it('handles DELETE_EXPENSE with 0 matches', async () => {
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'Delete 999 expense',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: {
          parseExpenseMessage: async () => ({ intent: 'DELETE_EXPENSE', amount: 999 }),
        },
        expenseService: {
          findExpensesForDeletion: async () => [],
        },
      }
    );

    assert.match(reply, /No matching active expense found/i);
  });

  it('handles DELETE_EXPENSE with multiple matches and lets user pick by number', async () => {
    let deletedId = null;
    let storedPending = null;

    const mockDeps = {
      reliabilityService: {
        getPendingDeletion: async () => storedPending,
        savePendingDeletionCandidates: async (phone, candidateIds) => {
          storedPending = { phone_number: phone, expense_id: null, candidate_ids: candidateIds };
        },
        clearPendingDeletion: async () => {
          storedPending = null;
        },
      },
      geminiService: {
        parseExpenseMessage: async () => ({ intent: 'DELETE_EXPENSE', amount: 350 }),
      },
      expenseService: {
        findExpensesForDeletion: async () => [
          { id: 'exp-1', amount: 350, category: 'Food', description: 'Dinner', expense_date: '2026-12-21' },
          { id: 'exp-2', amount: 350, category: 'Food', description: 'Lunch', expense_date: '2026-12-19' },
        ],
        deleteExpenseById: async (_phone, id) => {
          deletedId = id;
          return { id, amount: 350, category: 'Food', description: 'Lunch', expense_date: '2026-12-19' };
        },
      },
    };

    const listReply = await expenseBotService.processIncomingMessage('919839800903', 'Delete 350 expense', mockDeps);
    assert.equal(deletedId, null);
    assert.match(listReply, /Multiple matching expenses found \(2\)/);
    assert.match(listReply, /1\. \*₹350\* — Dinner/);
    assert.match(listReply, /2\. \*₹350\* — Lunch/);

    const pickReply = await expenseBotService.processIncomingMessage('919839800903', '2', mockDeps);
    assert.equal(deletedId, 'exp-2');
    assert.match(pickReply, /Expense Deleted/);
    assert.match(pickReply, /Lunch/);
  });
});

describe('budgetService & Milestone 8 intents', () => {
  it('computes remaining budget, percent used, and daily allowance accurately', () => {
    const metrics = budgetService.computeBudgetMetrics(10000, 5000, 10);
    assert.equal(metrics.remaining, 5000);
    assert.equal(metrics.percent_used, 50);
    assert.equal(metrics.daily_allowance, 500);
  });

  it('rejects SET_BUDGET without an amount', () => {
    const result = geminiService.validateParsedResult(
      { intent: 'SET_BUDGET', category: 'Food', amount: null },
      '2026-12-19'
    );
    assert.equal(result.intent, 'CLARIFICATION_REQUIRED');
    assert.match(result.reply_message, /budget amount/i);
  });

  it('handles DAILY_SPENDING_ALLOWANCE', async () => {
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'How much can I spend per day?',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: {
          parseExpenseMessage: async () => ({ intent: 'DAILY_SPENDING_ALLOWANCE', category: null }),
        },
        budgetService: {
          getBudgetStatus: async () => ({
            category: null,
            month: '2026-12',
            budget: 15000,
            spent: 5000,
            remaining: 10000,
            percent_used: 33.3,
            days_remaining: 10,
            daily_allowance: 1000,
          }),
        },
      }
    );

    assert.match(reply, /Daily Spending Allowance/);
    assert.match(reply, /₹1,000\/day/);
  });

  it('labels SPENDING_FORECAST clearly as an estimate', async () => {
    const reply = await expenseBotService.processIncomingMessage(
      '919839800903',
      'What is my spending forecast?',
      {
        reliabilityService: { getPendingDeletion: async () => null },
        geminiService: {
          parseExpenseMessage: async () => ({ intent: 'SPENDING_FORECAST' }),
        },
        budgetService: {
          getSpendingForecast: async () => ({
            month: '2026-12',
            spent_so_far: 6000,
            days_elapsed: 15,
            days_remaining: 17,
            days_in_month: 31,
            average_daily_spend: 400,
            estimated_month_end: 12400,
            overall_budget: 15000,
          }),
        },
      }
    );

    assert.match(reply, /Estimated Month-End Forecast/);
    assert.match(reply, /₹12,400/);
    assert.match(reply, /estimate/i);
  });
});
