'use client';

import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogIn,
  User,
  WifiOff,
} from 'lucide-react';
import {
  type CashierSession,
  requestCashierToken,
  saveCashierSession,
  setAuthToken,
} from '../services/setaraAuth';
import { cn } from '../utils/format';

interface CashierLoginViewProps {
  isOnline: boolean;
  onSuccess: (session: CashierSession) => void;
  onBackToPortal: () => void;
}

const MIN_ACCESS_CODE_LENGTH = 4;

/**
 * Halaman login konsol kasir SETARA.
 *
 * Koneksi backend siap pakai:
 * - Saat `NEXT_PUBLIC_SETARA_MODE="live"` dan `NEXT_PUBLIC_CORE_API_URL` diisi,
 *   form ini otomatis memanggil `POST {CORE_API_URL}/api/v1/auth/cashier`
 *   dengan payload `{ access_code }`, lalu menyimpan token Bearer `barista`
 *   ke `localStorage` via `setaraAuth.ts`.
 * - Password / kode akses tidak pernah disimpan di storage browser.
 */
export function CashierLoginView({
  isOnline,
  onSuccess,
  onBackToPortal,
}: CashierLoginViewProps) {
  const [displayName, setDisplayName] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isLiveMode =
    (process.env.NEXT_PUBLIC_SETARA_MODE ?? 'mock').toLowerCase() === 'live';
  const coreApiBaseUrl = (process.env.NEXT_PUBLIC_CORE_API_URL ?? '').trim();

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedCode = accessCode.trim();
    const cleanName = displayName.trim() || 'Kasir';

    if (!trimmedCode) {
      setErrorMessage('Masukkan kode akses kasir terlebih dahulu.');
      return;
    }

    if (trimmedCode.length < MIN_ACCESS_CODE_LENGTH) {
      setErrorMessage(
        `Kode akses minimal ${MIN_ACCESS_CODE_LENGTH} karakter.`
      );
      return;
    }

    if (!isOnline && isLiveMode) {
      setErrorMessage(
        'Tidak ada koneksi internet. Periksa jaringan lalu coba masuk kembali.'
      );
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      if (isLiveMode) {
        if (!coreApiBaseUrl) {
          throw new Error(
            'Alamat server kasir belum dikonfigurasi. Hubungi pengelola sistem.'
          );
        }
        // Memanggil POST /api/v1/auth/cashier dengan body { access_code }
        await requestCashierToken(coreApiBaseUrl, trimmedCode);
      } else {
        // Mode lokal sementara sebelum backend aktif (tidak menyimpan kode akses asli)
        await new Promise((resolve) => setTimeout(resolve, 260));
        setAuthToken('barista', 'mock:barista');
      }

      const session: CashierSession = {
        displayName: cleanName,
        authenticatedAt: new Date().toISOString(),
        mode: isLiveMode ? 'live' : 'mock',
      };
      saveCashierSession(session);
      setAccessCode('');
      onSuccess(session);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Gagal masuk ke konsol kasir. Silakan coba lagi.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip text-ink">
      {/* Compact Brand Header */}
      <header className="border-b-2 border-ink bg-canvas/95">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:h-16 sm:px-6">
          <button
            type="button"
            onClick={onBackToPortal}
            title="Pilih halaman peran"
            className="inline-flex min-h-[40px] items-center rounded-lg border-2 border-ink bg-status-ok-solid px-3.5 py-1 font-display text-base font-extrabold tracking-tight text-ink shadow-[2px_2px_0_#111111] whitespace-nowrap shrink-0 cursor-pointer sm:text-lg"
          >
            SETARA
          </button>

          <button
            type="button"
            onClick={onBackToPortal}
            className="nb-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-extrabold text-ink hover:bg-surface-subtle cursor-pointer whitespace-nowrap sm:text-sm"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" strokeWidth={2.4} aria-hidden="true" />
            <span>Pilih Peran</span>
          </button>
        </div>
      </header>

      {/* Centered Login Card */}
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-8 sm:px-6 sm:py-12">
        <section
          aria-labelledby="cashier-login-heading"
          className="nb-card rounded-2xl bg-surface p-5 sm:p-6"
        >
          <div className="flex items-start gap-3 border-b-2 border-ink pb-4">
            <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-ink bg-status-ok-solid text-ink shadow-[2px_2px_0_#111111]">
              <KeyRound className="h-6 w-6" strokeWidth={2.4} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1
                id="cashier-login-heading"
                className="font-display text-xl font-extrabold leading-tight text-ink sm:text-2xl"
              >
                Masuk Konsol Kasir
              </h1>
              <p className="mt-1 text-xs font-medium leading-relaxed text-ink-secondary sm:text-sm">
                Masukkan kode akses toko untuk membuka pesanan pelanggan dan kelola ketersediaan menu.
              </p>
            </div>
          </div>

          {!isOnline && isLiveMode && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-xl border-2 border-ink bg-highlight p-3 text-xs font-bold text-ink"
            >
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
              <span>
                Perangkat sedang offline. Sambungkan internet untuk memverifikasi kode akses kasir.
              </span>
            </div>
          )}

          {errorMessage && (
            <div
              id="cashier-login-error"
              role="alert"
              aria-live="assertive"
              className="mt-4 flex items-start gap-2.5 rounded-xl border-2 border-ink bg-status-err-bg p-3 text-xs font-extrabold text-status-err sm:text-sm"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-status-err"
                strokeWidth={2.6}
                aria-hidden="true"
              />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
            {/* Optional Display Name */}
            <div>
              <label
                htmlFor="cashier-display-name"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold text-ink sm:text-sm"
              >
                <User className="h-4 w-4 shrink-0" strokeWidth={2.4} aria-hidden="true" />
                <span>Nama Kasir</span>
                <span className="font-semibold text-ink-muted">(opsional)</span>
              </label>
              <input
                id="cashier-display-name"
                name="displayName"
                type="text"
                autoComplete="name"
                maxLength={40}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Contoh: Raka"
                disabled={isSubmitting}
                className="h-12 w-full rounded-xl border-2 border-ink bg-canvas px-3.5 text-sm font-semibold text-ink placeholder:text-ink-muted focus:border-accent disabled:opacity-60"
              />
            </div>

            {/* Required Access Code */}
            <div>
              <label
                htmlFor="cashier-access-code"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold text-ink sm:text-sm"
              >
                <KeyRound className="h-4 w-4 shrink-0" strokeWidth={2.4} aria-hidden="true" />
                <span>Kode Akses Kasir</span>
                <span aria-hidden="true" className="text-accent">*</span>
              </label>

              <div className="relative">
                <input
                  id="cashier-access-code"
                  name="accessCode"
                  type={showCode ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  minLength={MIN_ACCESS_CODE_LENGTH}
                  value={accessCode}
                  onChange={(e) => {
                    setAccessCode(e.target.value);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="Masukkan kode akses"
                  aria-invalid={Boolean(errorMessage)}
                  aria-describedby={
                    errorMessage ? 'cashier-login-error' : 'cashier-code-hint'
                  }
                  disabled={isSubmitting}
                  className={cn(
                    'h-12 w-full rounded-xl border-2 border-ink bg-canvas pl-3.5 pr-12 font-mono text-sm font-bold tracking-wider text-ink placeholder:font-sans placeholder:font-semibold placeholder:tracking-normal placeholder:text-ink-muted focus:border-accent disabled:opacity-60',
                    errorMessage && 'bg-status-err-bg/30'
                  )}
                />
                <button
                  type="button"
                  onClick={() => setShowCode((prev) => !prev)}
                  aria-label={
                    showCode ? 'Sembunyikan kode akses' : 'Tampilkan kode akses'
                  }
                  aria-pressed={showCode}
                  className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg border-2 border-transparent text-ink hover:border-ink hover:bg-surface-subtle cursor-pointer"
                >
                  {showCode ? (
                    <EyeOff className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
                  )}
                </button>
              </div>

              <p
                id="cashier-code-hint"
                className="mt-1.5 text-xs font-medium text-ink-secondary"
              >
                {isLiveMode
                  ? 'Gunakan kode akses kasir yang diberikan pengelola toko.'
                  : 'Mode uji coba: masukkan kode minimal 4 karakter untuk membuka konsol kasir.'}
              </p>
            </div>

            <button
              type="submit"
              disabled={isSubmitting || (isLiveMode && !isOnline)}
              className="nb-btn inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-status-ok-solid px-5 py-3 font-display text-sm font-extrabold text-ink hover:bg-emerald-300 disabled:bg-surface-subtle disabled:text-ink-muted cursor-pointer disabled:cursor-not-allowed sm:text-base"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  <span>Memeriksa Akses…</span>
                </>
              ) : (
                <>
                  <LogIn className="h-5 w-5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                  <span>Masuk Konsol Kasir</span>
                </>
              )}
            </button>
          </form>
        </section>

        <p className="mt-5 text-center text-xs font-semibold text-ink-secondary">
          Bukan kasir?{' '}
          <a
            href="/pelanggan"
            className="font-extrabold text-ink underline underline-offset-2 hover:text-accent"
          >
            Buka halaman pelanggan
          </a>
        </p>
      </main>
    </div>
  );
}
