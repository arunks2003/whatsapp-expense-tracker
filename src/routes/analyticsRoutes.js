import express from 'express';
import analyticsService from '../services/analyticsService.js';
import aiInsightsService from '../services/aiInsightsService.js';
import { ALLOWED_PERIODS, isValidDateString } from '../utils/dateUtils.js';

const router = express.Router();

function requirePhoneParam(phoneNumber, res) {
  if (!phoneNumber || typeof phoneNumber !== 'string' || !phoneNumber.trim()) {
    res.status(400).json({ status: 'error', message: 'phone_number query parameter is required.' });
    return null;
  }
  return phoneNumber.trim();
}

function parseAnalyticsQuery(query, res) {
  const phoneNumber = requirePhoneParam(query.phone_number, res);
  if (!phoneNumber) return null;

  const { period, start_date, end_date, category } = query;

  if (period && !ALLOWED_PERIODS.includes(period)) {
    res.status(400).json({
      status: 'error',
      message: `period must be one of: ${ALLOWED_PERIODS.join(', ')}`,
    });
    return null;
  }

  if (start_date && !isValidDateString(start_date)) {
    res.status(400).json({ status: 'error', message: 'start_date must be in YYYY-MM-DD format.' });
    return null;
  }

  if (end_date && !isValidDateString(end_date)) {
    res.status(400).json({ status: 'error', message: 'end_date must be in YYYY-MM-DD format.' });
    return null;
  }

  return {
    phoneNumber,
    options: {
      period: period || null,
      startDate: start_date || null,
      endDate: end_date || null,
      category: typeof category === 'string' && category.trim() ? category.trim() : null,
    },
  };
}

/**
 * GET /api/analytics?phone_number=...&period=this_month&start_date=...&end_date=...&category=...
 * Returns deterministic backend spending analytics for the requested period.
 */
router.get('/', async (req, res) => {
  try {
    const parsed = parseAnalyticsQuery(req.query, res);
    if (!parsed) return;

    const analytics = await analyticsService.getSpendingAnalytics(
      parsed.phoneNumber,
      parsed.options
    );

    return res.status(200).json({
      status: 'ok',
      data: analytics,
    });
  } catch (err) {
    console.error('Error computing analytics:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

/**
 * GET /api/analytics/insights?phone_number=...&period=this_month&category=...&include_ai=true
 * Computes analytics once and returns structured insights (Gemini with deterministic fallback).
 */
router.get('/insights', async (req, res) => {
  try {
    const parsed = parseAnalyticsQuery(req.query, res);
    if (!parsed) return;

    const analytics = await analyticsService.getSpendingAnalytics(
      parsed.phoneNumber,
      parsed.options
    );

    const includeAi = req.query.include_ai !== 'false';
    const insights = includeAi
      ? await aiInsightsService.generateSpendingInsights(analytics)
      : analyticsService.buildDeterministicInsights(analytics);

    return res.status(200).json({
      status: 'ok',
      data: {
        analytics,
        insights,
      },
    });
  } catch (err) {
    console.error('Error generating analytics insights:', err.message);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

export default router;
