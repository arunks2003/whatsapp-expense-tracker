const crypto = require('crypto');

/**
 * Protects private REST API endpoints (/api/expenses, /api/budgets) using API_AUTH_TOKEN.
 * Accepts either "x-api-key: <token>" or "Authorization: Bearer <token>".
 */
function requireApiAuth(req, res, next) {
  const expectedToken = process.env.API_AUTH_TOKEN;

  if (!expectedToken) {
    console.error('API_AUTH_TOKEN is not configured in environment variables.');
    return res.status(500).json({
      status: 'error',
      message: 'Server authentication is not configured.',
    });
  }

  let providedToken = req.headers['x-api-key'];
  if (!providedToken && typeof req.headers.authorization === 'string') {
    const match = req.headers.authorization.match(/^Bearer\s+(.+)$/i);
    if (match) {
      providedToken = match[1];
    }
  }

  if (typeof providedToken !== 'string' || !providedToken) {
    return res.status(401).json({
      status: 'error',
      message: 'Unauthorized: missing API token.',
    });
  }

  const providedBuf = Buffer.from(providedToken);
  const expectedBuf = Buffer.from(expectedToken);

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return res.status(401).json({
      status: 'error',
      message: 'Unauthorized: invalid API token.',
    });
  }

  return next();
}

module.exports = requireApiAuth;
