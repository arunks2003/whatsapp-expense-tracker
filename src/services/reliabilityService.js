import supabase from '../config/supabase.js';

/**
 * Atomically claims a WhatsApp message ID in Supabase.
 * Returns true if claimed (first delivery), false if already processed/in-flight (duplicate).
 */
export async function claimMessageId(messageId, senderPhone) {
  const { error } = await supabase
    .from('processed_messages')
    .insert({
      message_id: messageId,
      sender_phone: senderPhone,
      status: 'processing',
    });

  if (error) {
    // PostgreSQL unique_violation (23505) means another request already claimed this message_id
    if (error.code === '23505') {
      return false;
    }
    throw new Error(`Failed to claim message idempotency lock: ${error.message}`);
  }

  return true;
}

/**
 * Marks a claimed message as completed.
 */
export async function markMessageCompleted(messageId) {
  const { error } = await supabase
    .from('processed_messages')
    .update({ status: 'completed' })
    .eq('message_id', messageId);

  if (error) {
    console.error(`Failed to mark message ${messageId} completed:`, error.message);
  }
}

/**
 * Saves or replaces a pending deletion confirmation bound to a specific phone number and expense ID.
 */
export async function savePendingDeletion(phoneNumber, expenseId, ttlMs = 5 * 60 * 1000) {
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  const { error } = await supabase
    .from('pending_deletions')
    .upsert(
      {
        phone_number: phoneNumber,
        expense_id: expenseId,
        candidate_ids: null,
        expires_at: expiresAt,
      },
      { onConflict: 'phone_number' }
    );

  if (error) {
    throw new Error(`Failed to save pending deletion: ${error.message}`);
  }
}

/**
 * Saves multiple candidate expense IDs so the user can pick one by number (1..N).
 */
export async function savePendingDeletionCandidates(phoneNumber, candidateIds, ttlMs = 5 * 60 * 1000) {
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  const { error } = await supabase
    .from('pending_deletions')
    .upsert(
      {
        phone_number: phoneNumber,
        expense_id: null,
        candidate_ids: candidateIds,
        expires_at: expiresAt,
      },
      { onConflict: 'phone_number' }
    );

  if (error) {
    throw new Error(`Failed to save pending deletion candidates: ${error.message}`);
  }
}

/**
 * Fetches an active (non-expired) pending deletion for the given phone number.
 */
export async function getPendingDeletion(phoneNumber) {
  const { data, error } = await supabase
    .from('pending_deletions')
    .select('phone_number, expense_id, candidate_ids, expires_at')
    .eq('phone_number', phoneNumber)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch pending deletion: ${error.message}`);
  }

  if (!data) {
    return null;
  }

  if (new Date(data.expires_at).getTime() <= Date.now()) {
    await clearPendingDeletion(phoneNumber);
    return null;
  }

  return data;
}

/**
 * Removes any pending deletion confirmation for the given phone number.
 */
export async function clearPendingDeletion(phoneNumber) {
  const { error } = await supabase
    .from('pending_deletions')
    .delete()
    .eq('phone_number', phoneNumber);

  if (error) {
    console.error(`Failed to clear pending deletion for ${phoneNumber}:`, error.message);
  }
}

export default {
  claimMessageId,
  markMessageCompleted,
  savePendingDeletion,
  savePendingDeletionCandidates,
  getPendingDeletion,
  clearPendingDeletion,
};
