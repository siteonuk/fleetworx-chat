const cron = require('node-cron');
const { logger, runAsSystem } = require('@librechat/data-schemas');
const { moveOldConversationsToHistory } = require('~/models');

const CHAT_RETENTION_DAYS = Number(process.env.CHAT_RETENTION_DAYS) || 30;

/**
 * Hides chats nobody has touched for CHAT_RETENTION_DAYS days. They are not lost: they move to
 * the `conversations_history` and `messages_history` collections. Pinned chats stay.
 */
const cleanup = async () => {
  try {
    await runAsSystem(() => moveOldConversationsToHistory(CHAT_RETENTION_DAYS));
  } catch (error) {
    logger.error('[cleanup] Error while moving old chats to the history', error);
  }
};

/** Cleans up once at start, then every night at midnight. */
const startScheduledCleanup = () => {
  cleanup();
  cron.schedule('0 0 * * *', cleanup);
  logger.info('[cleanup] Daily chat cleanup scheduled at midnight');
};

module.exports = { cleanup, startScheduledCleanup };
