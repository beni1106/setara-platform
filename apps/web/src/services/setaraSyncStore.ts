import { SEED_PRODUCTS } from '../data/seedCatalog';
import {
  OrderDraft,
  OrderTicket,
  Product,
  SessionMessage,
} from '../types/setara';
import { createId } from '../utils/format';

export interface SyncedSetaraState {
  lastMessageSeq?: number;
  sessionId: string;
  messages: SessionMessage[];
  draft: OrderDraft;
  ticket: OrderTicket | null;
  history: OrderTicket[];
  products: Product[];
  revisionAlert: string | null;
  updatedAt: string;
}

const STORAGE_KEY = 'setara_shared_session_v1';
const CHANNEL_NAME = 'setara-session-sync-v1';
const MAX_HISTORY_ITEMS = 50;

// Stable server snapshot keeps Next.js SSR and client hydration consistent.
const SERVER_SNAPSHOT = createInitialPlaceholderState();
let clientSnapshot: SyncedSetaraState | null = null;
const storeListeners = new Set<() => void>();
let stopExternalSubscription: (() => void) | null = null;

export function appendTicketToHistory(
  existing: OrderTicket[],
  ticket: OrderTicket
): OrderTicket[] {
  const withoutDup = existing.filter((t) => t.ticketNumber !== ticket.ticketNumber);
  return [ticket, ...withoutDup].slice(0, MAX_HISTORY_ITEMS);
}

/**
 * Normalizes product imageUrl values cached from older builds (e.g. Vite
 * `/src/assets/images/...` paths) to the Next.js `/images/...` public paths
 * while preserving the cashier's live `available` stock state.
 */
function normalizeProductImages(products: Product[]): Product[] {
  return products.map((product) => {
    const seed = SEED_PRODUCTS.find((s) => s.id === product.id);
    if (!seed?.imageUrl) return product;
    const isStaleOrMissing =
      !product.imageUrl || product.imageUrl.startsWith('/src/assets/images/');
    if (isStaleOrMissing || product.imageUrl !== seed.imageUrl) {
      return { ...product, imageUrl: seed.imageUrl };
    }
    return product;
  });
}

export function createInitialPlaceholderState(): SyncedSetaraState {
  const products = SEED_PRODUCTS.map((p) => ({
    ...p,
    optionGroups: p.optionGroups.map((g) => ({
      ...g,
      choices: g.choices.map((c) => ({ ...c })),
    })),
  }));

  return {
    sessionId: 'ses-initial',
    messages: [
      {
        id: 'msg-initial',
        role: 'agent',
        inputMode: 'text',
        content:
          'Halo, silakan sebutkan atau ketik pesanan Anda. Semua ucapan diubah menjadi teks agar bisa diperiksa sebelum dikirim ke kasir.',
        timestamp: '',
        highlightType: 'info',
      },
    ],
    draft: {
      orderId: 'ord-initial',
      orderNumber: 'STR----',
      version: 1,
      fulfillment: 'unset',
      items: [],
      subtotal: 0,
      status: 'drafting',
      customerApprovedVersion: null,
      cashierApprovedVersion: null,
      lastRevisionBy: null,
      lastRevisionNote: null,
      updatedAt: '',
    },
    ticket: null,
    history: [],
    products,
    revisionAlert: null,
    updatedAt: '',
  };
}

export function createFreshSyncedState(
  existingProducts?: Product[],
  existingHistory?: OrderTicket[]
): SyncedSetaraState {
  const now = new Date().toISOString();
  const orderNumber = `STR-${new Date().getHours().toString().padStart(2, '0')}${Math.floor(
    10 + Math.random() * 89
  )}`;

  const products =
    existingProducts && existingProducts.length > 0
      ? existingProducts
      : SEED_PRODUCTS.map((p) => ({
          ...p,
          optionGroups: p.optionGroups.map((g) => ({
            ...g,
            choices: g.choices.map((c) => ({ ...c })),
          })),
        }));

  return {
    sessionId: createId('ses'),
    messages: [
      {
        id: createId('msg'),
        role: 'agent',
        inputMode: 'text',
        content:
          'Halo, silakan sebutkan atau ketik pesanan Anda. Semua ucapan diubah menjadi teks agar bisa diperiksa sebelum dikirim ke kasir.',
        timestamp: now,
        highlightType: 'info',
      },
    ],
    draft: {
      orderId: createId('ord'),
      orderNumber,
      version: 1,
      fulfillment: 'unset',
      items: [],
      subtotal: 0,
      status: 'drafting',
      customerApprovedVersion: null,
      cashierApprovedVersion: null,
      lastRevisionBy: null,
      lastRevisionNote: null,
      updatedAt: now,
    },
    ticket: null,
    // Pertahankan riwayat tiket sebelumnya saat memulai sesi pesanan baru
    history: existingHistory ?? [],
    products,
    revisionAlert: null,
    updatedAt: now,
  };
}

export function loadSyncedState(): SyncedSetaraState {
  if (typeof window === 'undefined') return createFreshSyncedState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createFreshSyncedState();
    }
    const parsed = JSON.parse(raw) as Partial<SyncedSetaraState>;
    if (!parsed?.draft?.orderId || !Array.isArray(parsed.products)) {
      return createFreshSyncedState();
    }
    const normalized: SyncedSetaraState = {
      ...(parsed as SyncedSetaraState),
      products: normalizeProductImages(parsed.products),
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
    return normalized;
  } catch {
    return createFreshSyncedState();
  }
}


/** Read the persisted state once per client snapshot for useSyncExternalStore. */
export function getSyncedStateSnapshot(): SyncedSetaraState {
  if (!clientSnapshot) {
    clientSnapshot = loadSyncedState();
  }
  return clientSnapshot;
}

/** Stable placeholder used during SSR and the initial hydration pass. */
export function getServerSyncedStateSnapshot(): SyncedSetaraState {
  return SERVER_SNAPSHOT;
}

/** Subscribe React to local commits and updates broadcast from other tabs. */
export function subscribeToSyncedStateStore(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  storeListeners.add(onStoreChange);

  if (!stopExternalSubscription) {
    stopExternalSubscription = subscribeToSyncedState((incoming) => {
      clientSnapshot = incoming;
      storeListeners.forEach((listener) => listener());
    });
  }

  return () => {
    storeListeners.delete(onStoreChange);
    if (storeListeners.size === 0 && stopExternalSubscription) {
      stopExternalSubscription();
      stopExternalSubscription = null;
    }
  };
}

export function saveAndBroadcastSyncedState(next: SyncedSetaraState): void {
  clientSnapshot = next;
  storeListeners.forEach((listener) => listener());
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota error
  }
  try {
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channel.postMessage(next);
    channel.close();
  } catch {
    // BroadcastChannel unavailable in older browsers; storage event still syncs tabs
  }
}

export function subscribeToSyncedState(
  onReceive: (state: SyncedSetaraState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<Partial<SyncedSetaraState>>) => {
      if (event.data?.draft?.orderId && Array.isArray(event.data.products)) {
        onReceive({
          ...(event.data as SyncedSetaraState),
          products: normalizeProductImages(event.data.products),
          history: Array.isArray(event.data.history) ? event.data.history : [],
        });
      }
    };
  } catch {
    channel = null;
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY && event.newValue) {
      try {
        const parsed = JSON.parse(event.newValue) as Partial<SyncedSetaraState>;
        if (parsed?.draft?.orderId && Array.isArray(parsed.products)) {
          onReceive({
            ...(parsed as SyncedSetaraState),
            products: normalizeProductImages(parsed.products),
            history: Array.isArray(parsed.history) ? parsed.history : [],
          });
        }
      } catch {
        // ignore invalid payload
      }
    }
  };

  window.addEventListener('storage', handleStorage);

  return () => {
    window.removeEventListener('storage', handleStorage);
    if (channel) {
      channel.close();
    }
  };
}
