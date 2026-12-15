import { useCallback, useEffect, useState } from 'react';

export interface OnlineSyncStatus {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  setPendingCount: (count: number) => void;
  runSync: () => Promise<void>;
}

export function useOnlineStatus(onSyncRequested?: () => Promise<number>): OnlineSyncStatus {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);

  const runSync = useCallback(async () => {
    if (!onSyncRequested) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    setIsSyncing(true);
    setLastSyncError(null);
    try {
      const remaining = await onSyncRequested();
      setPendingCount(remaining);
      setLastSyncedAt(new Date().toISOString());
    } catch (err) {
      setLastSyncError(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setIsSyncing(false);
    }
  }, [onSyncRequested]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void runSync();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [runSync]);

  return {
    isOnline,
    isSyncing,
    pendingCount,
    lastSyncedAt,
    lastSyncError,
    setPendingCount,
    runSync,
  };
}
