import { act, renderHook } from '@testing-library/react';
import useInactivityLogout, {
  recordFreshSignIn,
  isInactivityExpired,
} from '../useInactivityLogout';

const KEY = 'lastActivityTimestamp';
const HOUR = 60 * 60 * 1000;
const wasActive = (hoursAgo: number) =>
  localStorage.setItem(KEY, String(Date.now() - hoursAgo * HOUR));

describe('useInactivityLogout', () => {
  const logout = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    logout.mockClear();
    localStorage.clear();
    document.cookie = 'fresh_sign_in=; path=/; max-age=0';
  });
  afterEach(() => jest.useRealTimers());

  it('keeps a user who was active 4 hours ago', () => {
    wasActive(4);
    renderHook(() => useInactivityLogout(true, logout));
    expect(logout).not.toHaveBeenCalled();
  });

  it('logs out a tab that is left open for more than 5 hours', () => {
    renderHook(() => useInactivityLogout(true, logout));
    act(() => void jest.advanceTimersByTime(4.9 * HOUR));
    expect(logout).not.toHaveBeenCalled();
    act(() => void jest.advanceTimersByTime(0.2 * HOUR));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('logs out on the first mouse move after the computer slept for 5 hours', () => {
    renderHook(() => useInactivityLogout(true, logout));
    jest.setSystemTime(Date.now() + 6 * HOUR);
    act(() => void window.dispatchEvent(new Event('mousemove')));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(isInactivityExpired()).toBe(true);
  });

  it('does not log out while the user keeps working', () => {
    renderHook(() => useInactivityLogout(true, logout));
    for (let hour = 0; hour < 8; hour++) {
      act(() => void jest.advanceTimersByTime(HOUR));
      act(() => void window.dispatchEvent(new Event('mousemove')));
    }
    expect(logout).not.toHaveBeenCalled();
  });

  it('starts the 5 hours again after a Centrax sign-on, and only then', () => {
    wasActive(6);
    recordFreshSignIn();
    expect(isInactivityExpired()).toBe(true);

    document.cookie = 'fresh_sign_in=1; path=/';
    recordFreshSignIn();
    expect(isInactivityExpired()).toBe(false);
    expect(document.cookie).not.toContain('fresh_sign_in');
  });
});
