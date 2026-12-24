import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Check, X } from 'lucide-react';

const UPDATE_RECOVERY_TIMEOUT_MS = 10_000;
const RELOAD_DELAY_MS = 600;

interface PwaUpdatePromptProps {
  isOffline: boolean;
  isBlocked: boolean;
}

export const PwaUpdatePrompt: React.FC<PwaUpdatePromptProps> = ({
  isOffline,
  isBlocked,
}) => {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [isDismissed, setIsDismissed] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isUpdated, setIsUpdated] = useState(false);

  const userApprovedReloadRef = useRef(false);
  const pendingReloadRef = useRef(false);
  const reloadingRef = useRef(false);
  const isMountedRef = useRef(true);
  const isBlockedRef = useRef(isBlocked);
  const isOfflineRef = useRef(isOffline);
  const isDismissedRef = useRef(isDismissed);
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const waitingStateListenerRef = useRef<(() => void) | null>(null);

  isBlockedRef.current = isBlocked;
  isOfflineRef.current = isOffline;
  isDismissedRef.current = isDismissed;

  const clearRecoveryTimer = () => {
    if (recoveryTimerRef.current) {
      clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
  };

  const clearReloadTimer = () => {
    if (reloadTimerRef.current) {
      clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = null;
    }
  };

  const detachWaitingStateListener = () => {
    if (waitingWorkerRef.current && waitingStateListenerRef.current) {
      waitingWorkerRef.current.removeEventListener(
        'statechange',
        waitingStateListenerRef.current
      );
    }
    waitingWorkerRef.current = null;
    waitingStateListenerRef.current = null;
  };

  const triggerReload = () => {
    clearRecoveryTimer();
    detachWaitingStateListener();
    if (reloadingRef.current) return;

    if (isBlockedRef.current || isOfflineRef.current || isDismissedRef.current) {
      pendingReloadRef.current = true;
      if (isMountedRef.current) {
        setIsUpdating(false);
        setIsUpdated(false);
        setWaitingWorker(null);
      }
      return;
    }

    pendingReloadRef.current = false;
    reloadingRef.current = true;
    if (isMountedRef.current) {
      setIsUpdating(false);
      setIsUpdated(true);
    }

    clearReloadTimer();
    reloadTimerRef.current = setTimeout(() => {
      reloadTimerRef.current = null;
      if (isBlockedRef.current || isOfflineRef.current || isDismissedRef.current) {
        reloadingRef.current = false;
        pendingReloadRef.current = true;
        if (isMountedRef.current) {
          setIsUpdated(false);
          setWaitingWorker(null);
        }
        return;
      }
      window.location.reload();
    }, RELOAD_DELAY_MS);
  };

  useEffect(() => {
    isMountedRef.current = true;
    if (
      typeof window === 'undefined' ||
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator)
    ) {
      return () => {
        isMountedRef.current = false;
        clearRecoveryTimer();
        clearReloadTimer();
        detachWaitingStateListener();
      };
    }

    let isMounted = true;
    let activeRegistration: ServiceWorkerRegistration | null = null;
    let trackedInstalling: ServiceWorker | null = null;

    const exposeWaitingWorker = (worker: ServiceWorker | null) => {
      if (!isMounted || !worker || reloadingRef.current) return;
      setWaitingWorker(worker);
      setIsDismissed(false);
    };

    const handleStateChange = () => {
      if (!trackedInstalling) return;
      if (
        trackedInstalling.state === 'installed' &&
        navigator.serviceWorker.controller
      ) {
        exposeWaitingWorker(trackedInstalling);
      }
    };

    const handleUpdateFound = () => {
      if (!activeRegistration?.installing) return;
      if (trackedInstalling) {
        trackedInstalling.removeEventListener('statechange', handleStateChange);
      }
      trackedInstalling = activeRegistration.installing;
      trackedInstalling.addEventListener('statechange', handleStateChange);
    };

    const handleControllerChange = () => {
      clearRecoveryTimer();
      detachWaitingStateListener();
      if (!userApprovedReloadRef.current || reloadingRef.current) return;

      if (isBlockedRef.current || isOfflineRef.current || isDismissedRef.current) {
        pendingReloadRef.current = true;
        if (isMounted) {
          setIsUpdating(false);
          setIsUpdated(false);
          setWaitingWorker(null);
        }
        return;
      }

      triggerReload();
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    navigator.serviceWorker
      .getRegistration('/')
      .then((reg) => {
        if (!isMounted || !reg) return;
        activeRegistration = reg;
        if (reg.waiting && navigator.serviceWorker.controller) {
          exposeWaitingWorker(reg.waiting);
        }
        reg.addEventListener('updatefound', handleUpdateFound);
        if (reg.installing) {
          handleUpdateFound();
        }
      })
      .catch(() => {
        // Ignore registration lookup failures silently
      });

    return () => {
      isMounted = false;
      isMountedRef.current = false;
      clearRecoveryTimer();
      clearReloadTimer();
      detachWaitingStateListener();
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      activeRegistration?.removeEventListener('updatefound', handleUpdateFound);
      trackedInstalling?.removeEventListener('statechange', handleStateChange);
    };
  }, []);

  useEffect(() => {
    if (
      pendingReloadRef.current &&
      userApprovedReloadRef.current &&
      !isBlocked &&
      !isOffline &&
      !isDismissed &&
      !reloadingRef.current
    ) {
      triggerReload();
    }
  }, [isBlocked, isOffline, isDismissed]);

  const handleRefresh = () => {
    if (!waitingWorker || isOfflineRef.current || isBlockedRef.current || isUpdating || isUpdated || reloadingRef.current) {
      return;
    }

    clearRecoveryTimer();
    detachWaitingStateListener();
    setIsUpdating(true);
    setIsUpdated(false);
    userApprovedReloadRef.current = true;
    pendingReloadRef.current = false;

    const resetUpdatingState = (clearStaleWorker: boolean) => {
      clearRecoveryTimer();
      detachWaitingStateListener();
      if (reloadingRef.current || pendingReloadRef.current || !isMountedRef.current) return;
      userApprovedReloadRef.current = false;
      setIsUpdating(false);
      if (clearStaleWorker) {
        setIsUpdated(false);
        setWaitingWorker(null);
      }
    };

    if (typeof waitingWorker.addEventListener === 'function') {
      const handleWaitingStateChange = () => {
        if (waitingWorker.state === 'activated') {
          if (userApprovedReloadRef.current) {
            triggerReload();
          }
        } else if (waitingWorker.state === 'redundant') {
          resetUpdatingState(true);
        }
      };
      waitingWorkerRef.current = waitingWorker;
      waitingStateListenerRef.current = handleWaitingStateChange;
      waitingWorker.addEventListener('statechange', handleWaitingStateChange);
    }

    recoveryTimerRef.current = setTimeout(() => {
      clearRecoveryTimer();
      detachWaitingStateListener();
      if (reloadingRef.current || pendingReloadRef.current) return;

      if (
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        typeof navigator.serviceWorker.getRegistration === 'function'
      ) {
        navigator.serviceWorker
          .getRegistration('/')
          .then((reg) => {
            resetUpdatingState(!reg?.waiting);
          })
          .catch(() => {
            resetUpdatingState(false);
          });
      } else {
        resetUpdatingState(false);
      }
    }, UPDATE_RECOVERY_TIMEOUT_MS);

    try {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      resetUpdatingState(false);
    }
  };

  const handleDismiss = () => {
    clearRecoveryTimer();
    clearReloadTimer();
    detachWaitingStateListener();
    userApprovedReloadRef.current = false;
    pendingReloadRef.current = false;
    setIsUpdating(false);
    setIsUpdated(false);
    setIsDismissed(true);
  };

  if ((!waitingWorker && !isUpdated) || isDismissed || isOffline || isBlocked) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 sm:right-auto z-40 max-w-sm flex items-center justify-between gap-3 rounded-xl bg-[#43423E] px-3.5 py-2.5 text-xs text-white shadow-xl border border-white/10"
    >
      {isUpdated ? (
        <span className="inline-flex items-center gap-2 font-medium leading-snug">
          <Check className="w-4 h-4 text-[#4ADE80] shrink-0" />
          <span>Updated! Reloading…</span>
        </span>
      ) : (
        <>
          <span className="font-medium leading-snug">
            A new version is available.
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isUpdating}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#C93B2C] hover:bg-[#B03022] active:bg-[#99261A] disabled:opacity-60 text-white font-semibold transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-1 focus-visible:ring-offset-[#43423E]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isUpdating ? 'animate-spin' : ''}`} />
              <span>{isUpdating ? 'Updating…' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss update notification"
              className="w-8 h-8 flex items-center justify-center rounded-lg text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </>
      )}
    </div>
  );
};
