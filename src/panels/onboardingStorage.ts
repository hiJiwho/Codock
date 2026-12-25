export const ONBOARDING_STORAGE_KEY = 'codock_onboarding_completed';

export function hasCompletedOnboarding(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    return store?.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.setItem(ONBOARDING_STORAGE_KEY, '1');
  } catch {
    // ignore storage quota errors
  }
}
