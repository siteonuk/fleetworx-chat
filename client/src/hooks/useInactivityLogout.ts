import { useEffect } from 'react';
import { throttle } from 'lodash';

/**
 * Logs the user out after 5 hours without any mouse, keyboard or touch activity.
 *
 * The time of the last activity is kept in localStorage, so all open tabs share it.
 * It is only reset by a new sign-in, never by a logout: that way every idle tab
 * sees that time is up, and a logout that failed is tried again on the next visit.
 */
const LAST_ACTIVITY_KEY = 'lastActivityTimestamp';
/** Set for one minute by the Centrax sign-on (api/server/controllers/auth/SSOController.js). */
const FRESH_SIGN_IN_COOKIE = 'fresh_sign_in';
const INACTIVITY_LIMIT_MS = 5 * 60 * 60 * 1000;
const SAVE_ACTIVITY_EVERY_MS = 60 * 1000;
const CHECK_EVERY_MS = 60 * 1000;

const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  'mousedown',
  'mousemove',
  'keydown',
  'scroll',
  'touchstart',
  'click',
];

export function isInactivityExpired(): boolean {
  const lastActivity = localStorage.getItem(LAST_ACTIVITY_KEY);
  if (!lastActivity) {
    return false;
  }
  return Date.now() - Number(lastActivity) > INACTIVITY_LIMIT_MS;
}

/** Starts the 5 hours again. Call it when the user is active or has just signed in. */
export function recordActivity(): void {
  localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
}

/**
 * Someone who was idle for 5 hours and then clicks the Centrax link has just signed in,
 * so the old activity time must not log them out again.
 */
export function recordFreshSignIn(): void {
  const hasJustSignedIn = document.cookie
    .split('; ')
    .some((cookie) => cookie.startsWith(`${FRESH_SIGN_IN_COOKIE}=`));
  if (!hasJustSignedIn) {
    return;
  }
  document.cookie = `${FRESH_SIGN_IN_COOKIE}=; path=/; max-age=0`;
  recordActivity();
}

export default function useInactivityLogout(isAuthenticated: boolean, logout: () => void) {
  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }

    let hasLoggedOut = false;

    const logoutIfIdle = (): boolean => {
      if (hasLoggedOut) {
        return true;
      }
      if (!isInactivityExpired()) {
        return false;
      }
      hasLoggedOut = true;
      logout();
      return true;
    };

    if (logoutIfIdle()) {
      return;
    }
    recordActivity();

    const saveActivity = throttle(recordActivity, SAVE_ACTIVITY_EVERY_MS);

    /** Check first: moving the mouse after 5 idle hours must log out, not start a new 5 hours. */
    const handleActivity = () => {
      if (!logoutIfIdle()) {
        saveActivity();
      }
    };

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, handleActivity, { passive: true });
    }
    /** Logs out a tab that is left open. */
    const timer = window.setInterval(logoutIfIdle, CHECK_EVERY_MS);

    return () => {
      window.clearInterval(timer);
      saveActivity.cancel();
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, handleActivity);
      }
    };
  }, [isAuthenticated, logout]);
}
