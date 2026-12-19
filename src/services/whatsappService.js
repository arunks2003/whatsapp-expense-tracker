const GRAPH_API_VERSION = 'v21.0';

/**
 * Sends a plain text WhatsApp message using the official Meta Graph API.
 */
export async function sendTextMessage(toPhoneNumber, messageText) {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!token || !phoneNumberId) {
    throw new Error('Missing WHATSAPP_TOKEN or WHATSAPP_PHONE_NUMBER_ID in environment variables.');
  }

  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: toPhoneNumber,
      type: 'text',
      text: {
        body: messageText,
      },
    }),
    signal: AbortSignal.timeout(10000),
  });

  const data = await response.json();

  if (!response.ok) {
    const errorMessage = data?.error?.message || 'Unknown Meta Graph API error';
    throw new Error(`Failed to send WhatsApp message: ${errorMessage}`);
  }

  return data;
}

export default {
  sendTextMessage,
};
