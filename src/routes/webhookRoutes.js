const crypto = require('crypto');
const express = require('express');
const whatsappService = require('../services/whatsappService');
const expenseBotService = require('../services/expenseBotService');
const reliabilityService = require('../services/reliabilityService');

/**
 * Verifies Meta's X-Hub-Signature-256 header using HMAC-SHA256 and META_APP_SECRET.
 */
function isValidMetaSignature(req) {
  const appSecret = process.env.META_APP_SECRET;
  const signatureHeader = req.headers['x-hub-signature-256'];

  if (!appSecret || !signatureHeader || !req.rawBody) {
    return false;
  }

  const expectedSignature =
    'sha256=' +
    crypto.createHmac('sha256', appSecret).update(req.rawBody).digest('hex');

  const signatureBuffer = Buffer.from(signatureHeader);
  const expectedBuffer = Buffer.from(expectedSignature);

  if (signatureBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(signatureBuffer, expectedBuffer);
}

/**
 * Creates the webhook router with optional dependency injection for testing.
 */
function createWebhookRouter(deps = {}) {
  const router = express.Router();
  const whatsapp = deps.whatsappService || whatsappService;
  const bot = deps.expenseBotService || expenseBotService;
  const reliability = deps.reliabilityService || reliabilityService;

  /**
   * GET /webhook
   * Meta calls this endpoint once when you register your webhook URL to verify ownership.
   */
  router.get('/', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;

    if (mode === 'subscribe' && token && token === verifyToken) {
      console.log('WhatsApp webhook verified successfully.');
      return res.status(200).send(challenge);
    }

    console.warn('WhatsApp webhook verification failed.');
    return res.sendStatus(403);
  });

  /**
   * POST /webhook
   * Verifies signature, enforces persistent idempotency, processes the message,
   * and only acknowledges 200 OK after durable handling.
   */
  router.post('/', async (req, res) => {
    if (!isValidMetaSignature(req)) {
      console.warn('Invalid Meta webhook signature.');
      return res.sendStatus(401);
    }

    try {
      const entry = req.body?.entry?.[0];
      const changeValue = entry?.changes?.[0]?.value;
      const message = changeValue?.messages?.[0];

      // Acknowledge non-message events (e.g., sent/delivered/read status updates)
      if (!message) {
        return res.sendStatus(200);
      }

      // Only respond to your authorized WhatsApp phone number
      const authorizedNumber = (process.env.AUTHORIZED_PHONE_NUMBER || '').replace(/^\+/, '').trim();
      const senderNumber = message.from;

      if (!authorizedNumber || senderNumber !== authorizedNumber) {
        console.warn(`Unauthorized sender ignored: ${senderNumber}`);
        return res.sendStatus(200);
      }

      // Ignore non-text messages (images, stickers, audio, etc.)
      if (message.type !== 'text' || !message.text?.body) {
        console.log(`Ignoring non-text message of type: ${message.type}`);
        return res.sendStatus(200);
      }

      // Persistent idempotency: atomically claim message_id in PostgreSQL
      const claimed = await reliability.claimMessageId(message.id, senderNumber);
      if (!claimed) {
        console.log(`Skipping duplicate message: ${message.id}`);
        return res.sendStatus(200);
      }

      const incomingText = message.text.body.trim();
      console.log(`Processing message ${message.id} from ${senderNumber}`);

      let replyText;
      try {
        replyText = await bot.processIncomingMessage(senderNumber, incomingText);
      } catch (processingErr) {
        // Return a safe error reply; keep idempotency claim so partial/failed runs don't duplicate writes
        console.error('Error processing message:', processingErr.message);
        replyText = '⚠️ Sorry, something went wrong while processing your request. Please try again.';
      }

      await reliability.markMessageCompleted(message.id);

      // Send WhatsApp reply; if delivery fails, log it without failing idempotency
      try {
        await whatsapp.sendTextMessage(senderNumber, replyText);
      } catch (replyErr) {
        console.error('Failed to send WhatsApp reply:', replyErr.message);
      }

      return res.sendStatus(200);
    } catch (err) {
      console.error('Webhook processing failed:', err.message);
      return res.sendStatus(500);
    }
  });

  return router;
}

const defaultRouter = createWebhookRouter();
defaultRouter.createWebhookRouter = createWebhookRouter;
defaultRouter.isValidMetaSignature = isValidMetaSignature;

module.exports = defaultRouter;
