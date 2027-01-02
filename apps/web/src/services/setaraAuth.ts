'use client';

/**
 * Autentikasi browser untuk SETARA Core API.
 * Token asli disimpan hanya di localStorage browser dan tidak pernah dicetak ke log.
 */

export type SetaraAuthRole = 'customer' | 'barista';

const STORAGE_KEYS: Record<SetaraAuthRole, string> = {
  customer: 'setara_auth_token_customer',
  barista: 'setara_auth_token_barista',
};

const EXPIRY_KEYS: Record<SetaraAuthRole, string> = {
  customer: 'setara_auth_expiry_customer',
  barista: 'setara_auth_expiry_barista',
};

const DEFAULT_DEV_TOKENS: Record<SetaraAuthRole, string> = {
  customer: process.env.NEXT_PUBLIC_DEV_CUSTOMER_TOKEN || 'dev:customer',
  barista: process.env.NEXT_PUBLIC_DEV_CASHIER_TOKEN || 'dev:barista',
};

const TOKEN_EXPIRY_BUFFER_MS = 60_000;

export function isSetaraAuthLiveMode(): boolean {
  return (process.env.NEXT_PUBLIC_SETARA_AUTH_MODE ?? 'mock').toLowerCase() === 'live';
}

function readStoredToken(role: SetaraAuthRole): string | null {
  if (typeof window === 'undefined') return null;

  try {
    const token = window.localStorage.getItem(STORAGE_KEYS[role])?.trim();
    if (!token) return null;

    // Token mock/dev tidak boleh dipakai ketika autentikasi Core API live aktif.
    if (token.startsWith('dev:') || token.startsWith('mock:')) {
      if (isSetaraAuthLiveMode()) {
        clearAuthToken(role);
        return null;
      }
      return token;
    }

    const rawExpiry = window.localStorage.getItem(EXPIRY_KEYS[role]);
    const expiry = rawExpiry ? Date.parse(rawExpiry) : Number.NaN;
    if (!Number.isFinite(expiry) || expiry <= Date.now() + TOKEN_EXPIRY_BUFFER_MS) {
      clearAuthToken(role);
      return null;
    }

    return token;
  } catch {
    return null;
  }
}

export function hasValidStoredAuthToken(role: SetaraAuthRole): boolean {
  return Boolean(readStoredToken(role));
}

export function getAuthToken(role: SetaraAuthRole): string {
  const stored = readStoredToken(role);
  if (stored) return stored;

  // Hindari mengirim token dev secara tidak sengaja saat integrasi Core API aktif.
  return isSetaraAuthLiveMode() ? '' : DEFAULT_DEV_TOKENS[role];
}

export function setAuthToken(
  role: SetaraAuthRole,
  token: string,
  expiresAt?: string
): void {
  if (typeof window === 'undefined') return;

  try {
    const trimmed = token.trim();
    if (trimmed) {
      window.localStorage.setItem(STORAGE_KEYS[role], trimmed);
      if (expiresAt) {
        window.localStorage.setItem(EXPIRY_KEYS[role], expiresAt);
      } else {
        window.localStorage.removeItem(EXPIRY_KEYS[role]);
      }
    } else {
      window.localStorage.removeItem(STORAGE_KEYS[role]);
      window.localStorage.removeItem(EXPIRY_KEYS[role]);
    }
  } catch {
    // Storage browser dapat diblokir oleh kebijakan browser.
  }
}

export function clearAuthToken(role: SetaraAuthRole): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEYS[role]);
    window.localStorage.removeItem(EXPIRY_KEYS[role]);
  } catch {
    // Abaikan jika storage diblokir browser.
  }
}

export function buildAuthHeaders(role: SetaraAuthRole): Record<string, string> {
  const token = getAuthToken(role);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

interface AuthTokenData {
  token?: string;
  access_token?: string;
  token_type?: string;
  role?: string;
  expires_at?: string;
}

interface AuthTokenResponse {
  data?: AuthTokenData;
  token?: string;
  access_token?: string;
}

function extractAuthData(payload: AuthTokenResponse): { token: string; expiresAt?: string } {
  const token =
    payload.data?.token ||
    payload.data?.access_token ||
    payload.token ||
    payload.access_token;

  if (!token) {
    throw new Error('Server autentikasi tidak mengembalikan token.');
  }

  return { token, expiresAt: payload.data?.expires_at };
}

async function parseAuthResponse(response: Response, action: string): Promise<AuthTokenResponse> {
  if (!response.ok) {
    let code = '';
    try {
      const errorBody = (await response.json()) as { code?: string };
      code = errorBody.code ?? '';
    } catch {
      // Respons error mungkin tidak berisi JSON.
    }

    if (response.status === 429) {
      throw new Error('Terlalu banyak percobaan. Tunggu beberapa saat lalu coba lagi.');
    }
    if (code === 'INVALID_ACCESS_CODE' || response.status === 401) {
      throw new Error('Kode akses kasir tidak valid.');
    }
    throw new Error(`${action} gagal (HTTP ${response.status}).`);
  }

  return (await response.json()) as AuthTokenResponse;
}

/** Membuat token customer hanya jika belum ada token valid yang tersimpan. */
export async function ensureGuestToken(coreApiBaseUrl: string): Promise<string> {
  const savedToken = readStoredToken('customer');
  if (savedToken) return savedToken;
  return requestGuestToken(coreApiBaseUrl);
}

/** POST /api/v1/auth/guest — backend mengeluarkan token customer selama 24 jam. */
export async function requestGuestToken(coreApiBaseUrl: string): Promise<string> {
  const baseUrl = coreApiBaseUrl.replace(/\/+$/, '');
  const response = await fetch(`${baseUrl}/api/v1/auth/guest`, {
    method: 'POST',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  const payload = await parseAuthResponse(response, 'Meminta token customer');
  const { token, expiresAt } = extractAuthData(payload);
  setAuthToken('customer', token, expiresAt);
  return token;
}

/** POST /api/v1/auth/cashier — menukar access code dengan token kasir 12 jam. */
export async function requestCashierToken(
  coreApiBaseUrl: string,
  accessCode: string
): Promise<string> {
  const baseUrl = coreApiBaseUrl.replace(/\/+$/, '');
  const response = await fetch(`${baseUrl}/api/v1/auth/cashier`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ access_code: accessCode.trim() }),
    cache: 'no-store',
  });
  const payload = await parseAuthResponse(response, 'Login kasir');
  const { token, expiresAt } = extractAuthData(payload);
  setAuthToken('barista', token, expiresAt);
  return token;
}

export interface CashierSession {
  displayName: string;
  authenticatedAt: string;
  mode: 'mock' | 'live';
}

const CASHIER_SESSION_KEY = 'setara_cashier_session_v1';

/** Mengambil metadata sesi kasir; sesi live dianggap tidak valid jika token kedaluwarsa. */
function parseCashierSession(raw: string | null): CashierSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CashierSession>;
    if (!parsed?.authenticatedAt) return null;

    const mode = parsed.mode === 'live' ? 'live' : 'mock';
    if (isSetaraAuthLiveMode()) {
      if (mode !== 'live' || !hasValidStoredAuthToken('barista')) return null;
    } else if (mode === 'live' && !hasValidStoredAuthToken('barista')) {
      return null;
    }

    return {
      displayName:
        typeof parsed.displayName === 'string' && parsed.displayName.trim()
          ? parsed.displayName.trim()
          : 'Kasir',
      authenticatedAt: parsed.authenticatedAt,
      mode,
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

  if (cachedCashierSession?.mode === 'live' && !hasValidStoredAuthToken('barista')) {
    return null;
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
    if (event.key === CASHIER_SESSION_KEY || event.key === STORAGE_KEYS.barista || event.key === EXPIRY_KEYS.barista) {
      onStoreChange();
    }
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
    // Abaikan jika storage diblokir browser.
  }
}

export function clearCashierSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CASHIER_SESSION_KEY);
    notifyCashierSessionChange();
  } catch {
    // Abaikan jika storage diblokir browser.
  }
}

/** Menghapus token kasir dan metadata sesi kasir saat logout. */
export function signOutCashier(): void {
  clearAuthToken('barista');
  clearCashierSession();
}
