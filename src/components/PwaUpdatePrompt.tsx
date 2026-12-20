import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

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
  const reloadingRef = useRef(false);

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
      if (!userApprovedReloadRef.current || reloadingRef.current) return;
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
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      activeRegistration?.removeEventListener('updatefound', handleUpdateFound);
      trackedInstalling?.removeEventListener('statechange', handleStateChange);
    };
  }, []);

  const handleRefresh = () => {
    if (!waitingWorker || isOffline || isBlocked || isUpdating) return;
    setIsUpdating(true);
    userApprovedReloadRef.current = true;
    try {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      userApprovedReloadRef.current = false;
      setIsUpdating(false);
    }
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
          onClick={() => setIsDismissed(true)}
          aria-label="Dismiss update notification"
          className="w-8 h-8 flex items-center justify-center rounded-lg text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
