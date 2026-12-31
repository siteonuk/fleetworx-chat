const { logger, runAsSystem } = require('@librechat/data-schemas');
const { findSession } = require('~/models');

/**
 * Files under /files (Centrax cost files, Excel exports) are only for people who are signed in.
 *
 * Until 31 Dec 2026 anyone with the link could open them, also without a login.
 *
 *   signed in, clicks the file in the chat   → the file
 *   not signed in, or signed out since       → 401, "Please sign in…"
 *
 * A browser sends no login token when a link is clicked, only its cookies. The `refreshToken`
 * cookie belongs to a saved session, and that session is gone after sign-out or when it expires.
 */
async function requireLoginForFiles(req, res, next) {
  // Client files must not be kept by a cache on the way: utils/staticCache.js then sends "no-store".
  res.locals.privateImageCache = true;

  // Step 1: No cookie, so nobody is signed in.
  const refreshToken = req.cookies?.refreshToken;
  if (!refreshToken) {
    return askToSignIn(res);
  }

  // Step 2: Is there still a session for this cookie?
  try {
    const session = await runAsSystem(() => findSession({ refreshToken }));
    if (!session) {
      return askToSignIn(res);
    }
  } catch (error) {
    logger.error('[requireLoginForFiles] The session could not be checked', error);
    return res.status(503).send('The file cannot be opened right now. Please try again.');
  }

  // Step 3: Signed in, so send the file.
  return next();
}

function askToSignIn(res) {
  return res.status(401).send('Please sign in to the chat first, then open this file again.');
}

module.exports = requireLoginForFiles;
