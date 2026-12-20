import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

const UPDATE_RECOVERY_TIMEOUT_MS = 10_000;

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

  const userApprovedReloadRef = useRef(false);
  const pendingReloadRef = useRef(false);
  const reloadingRef = useRef(false);
  const isBlockedRef = useRef(isBlocked);
  const isOfflineRef = useRef(isOffline);
  const isDismissedRef = useRef(isDismissed);
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator)
    ) {
      return;
    }

    let isMounted = true;
    let activeRegistration: ServiceWorkerRegistration | null = null;
    let trackedInstalling: ServiceWorker | null = null;

    const exposeWaitingWorker = (worker: ServiceWorker | null) => {
      if (!isMounted || !worker) return;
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
        }
        return;
      }

      pendingReloadRef.current = false;
      reloadingRef.current = true;
      window.location.reload();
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
      clearRecoveryTimer();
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
      clearRecoveryTimer();
      pendingReloadRef.current = false;
      reloadingRef.current = true;
      window.location.reload();
    }
  }, [isBlocked, isOffline, isDismissed]);

  const handleRefresh = () => {
    if (!waitingWorker || isOfflineRef.current || isBlockedRef.current || isUpdating || reloadingRef.current) {
      return;
    }

    clearRecoveryTimer();
    detachWaitingStateListener();
    setIsUpdating(true);
    userApprovedReloadRef.current = true;
    pendingReloadRef.current = false;

    const resetUpdatingState = () => {
      clearRecoveryTimer();
      detachWaitingStateListener();
      if (reloadingRef.current || pendingReloadRef.current) return;
      userApprovedReloadRef.current = false;
      setIsUpdating(false);
    };

    if (typeof waitingWorker.addEventListener === 'function') {
      const handleWaitingStateChange = () => {
        if (waitingWorker.state === 'redundant') {
          resetUpdatingState();
        }
      };
      waitingWorkerRef.current = waitingWorker;
      waitingStateListenerRef.current = handleWaitingStateChange;
      waitingWorker.addEventListener('statechange', handleWaitingStateChange);
    }

    recoveryTimerRef.current = setTimeout(() => {
      resetUpdatingState();
    }, UPDATE_RECOVERY_TIMEOUT_MS);

    try {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      resetUpdatingState();
    }
  };

  const handleDismiss = () => {
    clearRecoveryTimer();
    detachWaitingStateListener();
    userApprovedReloadRef.current = false;
    pendingReloadRef.current = false;
    setIsUpdating(false);
    setIsDismissed(true);
  };

  if (!waitingWorker || isDismissed || isOffline || isBlocked) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 sm:right-auto z-40 max-w-sm flex items-center justify-between gap-3 rounded-xl bg-[#43423E] px-3.5 py-2.5 text-xs text-white shadow-xl border border-white/10"
    >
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
    </div>
  );
};
