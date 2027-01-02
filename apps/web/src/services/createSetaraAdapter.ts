import { SetaraServiceAdapter } from '../types/setara';
import { createMockSetaraAdapter } from './setaraAdapter';
import { createLiveSetaraAdapter } from './setaraLiveAdapter';

/**
 * Factory adapter otomatis:
 * - Default memakai `mock` lokal agar aman dijalankan tanpa backend.
 * - Set `NEXT_PUBLIC_SETARA_MODE=live` dan `NEXT_PUBLIC_CORE_API_URL`.
 * - Atur alamat Agent Runtime di server melalui `AI_RUNTIME_URL`.
 */
export function createSetaraAdapter(): SetaraServiceAdapter {
  const mode = (process.env.NEXT_PUBLIC_SETARA_MODE ?? 'mock').toLowerCase();
  const coreApiBaseUrl = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';

  if (mode === 'live' && coreApiBaseUrl) {
    return createLiveSetaraAdapter({ coreApiBaseUrl });
  }

  return createMockSetaraAdapter();
}
