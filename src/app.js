const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const supabase = require('./config/supabase');
const requireApiAuth = require('./middleware/apiAuth');
const expenseRoutes = require('./routes/expenseRoutes');
const budgetRoutes = require('./routes/budgetRoutes');
const webhookRoutes = require('./routes/webhookRoutes');

// Create the Express application instance
const app = express();

// Trust the first proxy (required on Render for accurate rate-limiting IP detection)
app.set('trust proxy', 1);

// Set security-related HTTP headers
app.use(helmet());

// Parse incoming JSON with a 100kb body size limit and keep rawBody for Meta signature verification
app.use(
  express.json({
    limit: '100kb',
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  })
);

// Rate limiting for private REST APIs
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'error', message: 'Too many API requests. Please try again later.' },
});

// Rate limiting for the WhatsApp webhook endpoint
const webhookLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'error', message: 'Too many webhook requests.' },
});

// Lightweight public health check for Render
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    message: 'WhatsApp Expense Tracker server is running',
  });
});

// WhatsApp webhook routes (protected by Meta verify token & X-Hub-Signature-256)
app.use('/webhook', webhookLimiter, webhookRoutes);

// Private REST APIs (protected by API_AUTH_TOKEN)
app.use('/api/expenses', apiLimiter, requireApiAuth, expenseRoutes);
app.use('/api/budgets', apiLimiter, requireApiAuth, budgetRoutes);

// Protected database connectivity check
app.get('/test-db', apiLimiter, requireApiAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id')
      .limit(1);

    if (error) {
      console.error('Supabase query error:', error.message);
      return res.status(500).json({
        status: 'error',
        message: 'Failed to connect to Supabase',
      });
    }

    return res.status(200).json({
      status: 'ok',
      message: 'Connected to Supabase successfully',
      rowCount: data.length,
    });
  } catch (err) {
    console.error('Unexpected database error:', err.message);
    return res.status(500).json({
      status: 'error',
      message: 'Unexpected error while testing database connection',
    });
  }
});

// Global error handler (prevents leaking stack traces or secrets)
app.use((err, req, res, _next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({
      status: 'error',
      message: 'Request payload is too large.',
    });
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid JSON payload.',
    });
  }

  console.error('Unhandled server error:', err.message);
  return res.status(500).json({
    status: 'error',
    message: 'Internal server error.',
  });
});

module.exports = app;
