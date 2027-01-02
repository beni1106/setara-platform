'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

export interface NetworkStatus {
  isOnline: boolean;
  justReconnected: boolean;
}

function subscribeToNetworkChanges(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('online', onStoreChange);
  window.addEventListener('offline', onStoreChange);
  return () => {
    window.removeEventListener('online', onStoreChange);
    window.removeEventListener('offline', onStoreChange);
  };
}

function getNetworkSnapshot(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

function getServerNetworkSnapshot(): boolean {
  return true;
}

export function useNetworkStatus(): NetworkStatus {
  const isOnline = useSyncExternalStore(
    subscribeToNetworkChanges,
    getNetworkSnapshot,
    getServerNetworkSnapshot
  );
  const [justReconnected, setJustReconnected] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const handleOnline = () => {
      setJustReconnected(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setJustReconnected(false);
        timerRef.current = null;
      }, 3600);
    };

    const handleOffline = () => {
      setJustReconnected(false);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  return { isOnline, justReconnected };
}
