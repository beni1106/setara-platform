import { SetaraServiceAdapter } from '../types/setara';
import { createMockSetaraAdapter } from './setaraAdapter';
import { createLiveSetaraAdapter } from './setaraLiveAdapter';

/**
 * Factory adapter otomatis:
 * - Default memakai `mock` lokal agar aman dijalankan tanpa backend.
 * - Set `NEXT_PUBLIC_SETARA_MODE=live`, `NEXT_PUBLIC_CORE_API_URL`, dan
 *   `NEXT_PUBLIC_AGENT_API_URL` di `.env.local` untuk terkoneksi ke backend
 *   Rust & AI Agent tim.
 */
export function createSetaraAdapter(): SetaraServiceAdapter {
  const mode = (process.env.NEXT_PUBLIC_SETARA_MODE ?? 'mock').toLowerCase();
  const coreApiBaseUrl = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';
  const agentApiBaseUrl = process.env.NEXT_PUBLIC_AGENT_API_URL ?? '';

  if (mode === 'live' && coreApiBaseUrl && agentApiBaseUrl) {
    return createLiveSetaraAdapter({
      coreApiBaseUrl,
      agentApiBaseUrl,
    });
  }

  return createMockSetaraAdapter();
}
