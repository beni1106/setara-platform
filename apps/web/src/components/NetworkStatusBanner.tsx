'use client';

import {
  AlertTriangle,
  RefreshCw,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { ApiErrorState } from '../types/setara';

interface NetworkStatusBannerProps {
  isOnline: boolean;
  justReconnected: boolean;
}

export function NetworkStatusBanner({
  isOnline,
  justReconnected,
}: NetworkStatusBannerProps) {
  if (isOnline && !justReconnected) return null;

  if (!isOnline) {
    return (
      <div
        role="alert"
        aria-live="assertive"
        className="border-b-2 border-ink bg-status-err-solid px-4 py-3 text-ink"
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2.5 text-sm font-extrabold">
          <WifiOff className="h-5 w-5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
          <p className="flex-1 leading-snug">
            Tidak ada koneksi internet. Pesanan yang sudah ada tetap aman tersimpan, tetapi pesan dan perubahan baru belum bisa dikirim.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b-2 border-ink bg-status-ok-solid px-4 py-2.5 text-ink"
    >
      <div className="mx-auto flex max-w-7xl items-center gap-2 text-xs font-extrabold sm:text-sm">
        <Wifi className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
        <span>Koneksi internet kembali terhubung. Anda dapat melanjutkan dan mengirim pesanan.</span>
      </div>
    </div>
  );
}

interface ApiErrorBannerProps {
  error: ApiErrorState;
  isRetrying?: boolean;
  onRetry?: () => void;
  onDismiss: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
}

export function ApiErrorBanner({
  error,
  isRetrying = false,
  onRetry,
  onDismiss,
  secondaryLabel,
  onSecondaryAction,
}: ApiErrorBannerProps) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="nb-card mb-5 flex flex-col gap-3 rounded-xl bg-status-err-solid p-4 text-ink sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
        <div>
          <p className="font-display text-sm font-extrabold">{error.title}</p>
          <p className="mt-0.5 text-xs font-semibold leading-relaxed sm:text-sm">
            {error.message}
          </p>
          <p className="mt-1 text-xs font-bold">
            Pesanan yang sudah ada tidak hilang.
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {onRetry && (
          <button
            type="button"
            disabled={isRetrying}
            onClick={onRetry}
            className="nb-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-highlight px-3.5 py-1.5 text-xs font-extrabold text-ink cursor-pointer disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRetrying ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isRetrying ? 'Mencoba…' : 'Coba lagi'}</span>
          </button>
        )}

        {secondaryLabel && onSecondaryAction && (
          <button
            type="button"
            onClick={onSecondaryAction}
            className="nb-btn-flat inline-flex min-h-[40px] items-center rounded-lg bg-surface px-3.5 py-1.5 text-xs font-extrabold text-ink hover:bg-surface-subtle cursor-pointer"
          >
            {secondaryLabel}
          </button>
        )}

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Tutup pesan kendala"
          className="nb-btn-flat inline-flex h-10 w-10 items-center justify-center rounded-lg bg-surface text-ink hover:bg-surface-subtle cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
