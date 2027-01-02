'use client';

/**
 * Manajemen token autentikasi terpusat untuk SETARA Core API & AI Runtime.
 *
 * Seluruh header `Authorization: Bearer <token>` diambil dari modul ini agar
 * mudah beralih antara token development lokal (`dev:customer`, `dev:barista`)
 * dan token sesi online (`POST /api/v1/auth/guest` & `POST /api/v1/auth/cashier`).
 */

export type SetaraAuthRole = 'customer' | 'barista';

const STORAGE_KEYS: Record<SetaraAuthRole, string> = {
  customer: 'setara_auth_token_customer',
  barista: 'setara_auth_token_barista',
};

const DEFAULT_DEV_TOKENS: Record<SetaraAuthRole, string> = {
  customer: process.env.NEXT_PUBLIC_DEV_CUSTOMER_TOKEN || 'dev:customer',
  barista: process.env.NEXT_PUBLIC_DEV_CASHIER_TOKEN || 'dev:barista',
};

export function getAuthToken(role: SetaraAuthRole): string {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEYS[role]);
      if (saved && saved.trim()) {
        return saved.trim();
      }
    } catch {
      // Abaikan jika storage diblokir browser
    }
  }
  return DEFAULT_DEV_TOKENS[role];
}

export function setAuthToken(role: SetaraAuthRole, token: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = token.trim();
    if (trimmed) {
      window.localStorage.setItem(STORAGE_KEYS[role], trimmed);
    } else {
      window.localStorage.removeItem(STORAGE_KEYS[role]);
    }
  } catch {
    // Abaikan jika storage diblokir browser
  }
}

export function clearAuthToken(role: SetaraAuthRole): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEYS[role]);
  } catch {
    // Abaikan jika storage diblokir browser
  }
}

export function buildAuthHeaders(role: SetaraAuthRole): Record<string, string> {
  const token = getAuthToken(role);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

interface AuthTokenResponse {
  data?: { token?: string; access_token?: string };
  token?: string;
  access_token?: string;
}

function extractToken(payload: AuthTokenResponse): string {
  const token =
    payload.data?.token ||
    payload.data?.access_token ||
    payload.token ||
    payload.access_token;
  if (!token) {
    throw new Error('Server autentikasi tidak mengembalikan token.');
  }
  return token;
}

/**
 * Meminta token tamu otomatis untuk pelanggan (POST /api/v1/auth/guest).
 */
export async function requestGuestToken(coreApiBaseUrl: string): Promise<string> {
  const baseUrl = coreApiBaseUrl.replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/api/v1/auth/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Gagal memperoleh token tamu (${res.status}).`);
  }
  const body = (await res.json()) as AuthTokenResponse;
  const token = extractToken(body);
  setAuthToken('customer', token);
  return token;
}

/**
 * Menukar kode akses kasir menjadi token barista (POST /api/v1/auth/cashier).
 */
export async function requestCashierToken(
  coreApiBaseUrl: string,
  accessCode: string
): Promise<string> {
  const baseUrl = coreApiBaseUrl.replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/api/v1/auth/cashier`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_code: accessCode.trim() }),
  });
  if (!res.ok) {
    throw new Error(
      res.status === 401 || res.status === 403
        ? 'Kode akses kasir tidak valid.'
        : `Gagal login kasir (${res.status}).`
    );
  }
  const body = (await res.json()) as AuthTokenResponse;
  const token = extractToken(body);
  setAuthToken('barista', token);
  return token;
}

export interface CashierSession {
  displayName: string;
  authenticatedAt: string;
  mode: 'mock' | 'live';
}

const CASHIER_SESSION_KEY = 'setara_cashier_session_v1';

/**
 * Mengambil metadata sesi kasir aktif (tanpa pernah menyimpan kode akses/password).
 */
function parseCashierSession(raw: string | null): CashierSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CashierSession>;
    if (!parsed?.authenticatedAt) return null;
    return {
      displayName:
        typeof parsed.displayName === 'string' && parsed.displayName.trim()
          ? parsed.displayName.trim()
          : 'Kasir',
      authenticatedAt: parsed.authenticatedAt,
      mode: parsed.mode === 'live' ? 'live' : 'mock',
    };
  } catch {
    return null;
  }
}

let cachedCashierSessionRaw: string | null | undefined;
let cachedCashierSession: CashierSession | null = null;

function readCashierSessionRaw(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(CASHIER_SESSION_KEY);
  } catch {
    return null;
  }
}

/** Stable snapshot for React's useSyncExternalStore. */
export function getCashierSessionSnapshot(): CashierSession | null {
  const raw = readCashierSessionRaw();
  if (raw !== cachedCashierSessionRaw) {
    cachedCashierSessionRaw = raw;
    cachedCashierSession = parseCashierSession(raw);
  }
  return cachedCashierSession;
}

export function getCashierSessionServerSnapshot(): CashierSession | null {
  return null;
}

const CASHIER_SESSION_CHANGE_EVENT = 'setara:cashier-session-change';

export function subscribeToCashierSession(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleStorage = (event: StorageEvent) => {
    if (event.key === CASHIER_SESSION_KEY) onStoreChange();
  };

  window.addEventListener('storage', handleStorage);
  window.addEventListener(CASHIER_SESSION_CHANGE_EVENT, onStoreChange);

  return () => {
    window.removeEventListener('storage', handleStorage);
    window.removeEventListener(CASHIER_SESSION_CHANGE_EVENT, onStoreChange);
  };
}

export function getCashierSession(): CashierSession | null {
  return getCashierSessionSnapshot();
}

function notifyCashierSessionChange(): void {
  if (typeof window !== 'undefined') {
    cachedCashierSessionRaw = undefined;
    window.dispatchEvent(new Event(CASHIER_SESSION_CHANGE_EVENT));
  }
}

export function saveCashierSession(session: CashierSession): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CASHIER_SESSION_KEY, JSON.stringify(session));
    notifyCashierSessionChange();
  } catch {
    // Abaikan jika storage diblokir browser
  }
}

export function clearCashierSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CASHIER_SESSION_KEY);
    notifyCashierSessionChange();
  } catch {
    // Abaikan jika storage diblokir browser
  }
}

/**
 * Menghapus token barista dan metadata sesi kasir secara bersamaan saat logout.
 */
export function signOutCashier(): void {
  clearAuthToken('barista');
  clearCashierSession();
}
