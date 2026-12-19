import crypto from 'crypto';
import express from 'express';
import whatsappService from '../services/whatsappService.js';
import expenseBotService from '../services/expenseBotService.js';
import reliabilityService from '../services/reliabilityService.js';

/**
 * Verifies Meta's X-Hub-Signature-256 header using HMAC-SHA256 and META_APP_SECRET.
 */
export function isValidMetaSignature(req) {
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
export function createWebhookRouter(deps = {}) {
  const router = express.Router();
  const whatsapp = deps.whatsappService || whatsappService;
  const bot = deps.expenseBotService || expenseBotService;
  const reliability = deps.reliabilityService || reliabilityService;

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

  router.post('/', async (req, res) => {
    if (!isValidMetaSignature(req)) {
      console.warn('Invalid Meta webhook signature.');
      return res.sendStatus(401);
    }

    try {
      const entry = req.body?.entry?.[0];
      const changeValue = entry?.changes?.[0]?.value;
      const message = changeValue?.messages?.[0];

      if (!message) {
        return res.sendStatus(200);
      }

      const authorizedNumber = (process.env.AUTHORIZED_PHONE_NUMBER || '').replace(/^\+/, '').trim();
      const senderNumber = message.from;

      if (!authorizedNumber || senderNumber !== authorizedNumber) {
        console.warn(`Unauthorized sender ignored: ${senderNumber}`);
        return res.sendStatus(200);
      }

      if (message.type !== 'text' || !message.text?.body) {
        console.log(`Ignoring non-text message of type: ${message.type}`);
        return res.sendStatus(200);
      }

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
        console.error('Error processing message:', processingErr.message);
        replyText = '⚠️ Sorry, something went wrong while processing your request. Please try again.';
      }

      await reliability.markMessageCompleted(message.id);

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

export default createWebhookRouter();
