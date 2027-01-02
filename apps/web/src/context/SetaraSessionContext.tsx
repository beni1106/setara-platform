'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { createSessionApiClient, pollLiveState, sessionCode, SessionUnavailableError } from '@/services/setaraLiveAdapter';
import {
  getCashierSessionSnapshot, getCashierSessionServerSnapshot, subscribeToCashierSession,
} from '@/services/setaraAuth';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { createSetaraAdapter } from '@/services/createSetaraAdapter';
import { fetchCoreCatalogProducts } from '@/services/setaraCoreCatalog';
import {
  appendTicketToHistory,
  createFreshSyncedState,
  getServerSyncedStateSnapshot,
  getSyncedStateSnapshot,
  saveAndBroadcastSyncedState,
  subscribeToSyncedStateStore,
  type SyncedSetaraState,
} from '@/services/setaraSyncStore';
import type {
  ApiErrorState,
  ClarificationOption,
  Product,
  RevisionChange,
  SelectedModifier,
} from '@/types/setara';
import { createId, createIdempotencyKey } from '@/utils/format';

interface ToastState {
  id: string;
  text: string;
  tone: 'ok' | 'warn';
}

type RetryAction =
  | { type: 'submitCustomerInput'; rawText: string; inputMode: 'voice' | 'text' }
  | {
      type: 'applyRevision';
      changes: RevisionChange[];
      actor: 'customer' | 'cashier';
      revisionNote?: string;
      toastText?: string;
      extraMessageText?: string;
    }
  | {
      type: 'selectClarificationOption';
      messageId: string;
      promptId: string;
      option: ClarificationOption;
    }
  | { type: 'approveByCustomer' }
  | { type: 'approveByCashier' };

interface SetaraSessionContextValue {
  state: SyncedSetaraState;
  sessionCode: string;
  selectSession: (id: string) => void;
  syncError: string | null;
  isOnline: boolean;
  justReconnected: boolean;
  isProcessing: boolean;
  isMutating: boolean;
  isApproving: boolean;
  apiError: ApiErrorState | null;
  toast: ToastState | null;
  showToast: (text: string, tone?: 'ok' | 'warn') => void;
  dismissToast: () => void;
  clearApiError: () => void;
  retryLastError: () => void;
  dismissRevisionAlert: () => void;
  startNewSession: () => void;
  clearHistory: () => void;
  submitCustomerInput: (rawText: string, inputMode: 'voice' | 'text') => Promise<boolean>;
  applyRevision: (
    changes: RevisionChange[],
    actor: 'customer' | 'cashier',
    revisionNote?: string,
    toastText?: string,
    extraMessageText?: string
  ) => Promise<void>;
  selectClarificationOption: (
    messageId: string,
    promptId: string,
    option: ClarificationOption
  ) => Promise<void>;
  addProductFromCatalog: (
    product: Product,
    quantity: number,
    modifiers: SelectedModifier[],
    note?: string
  ) => Promise<void>;
  approveByCustomer: () => Promise<void>;
  approveByCashier: () => Promise<void>;
  sendCashierQuickReply: (text: string) => void;
  toggleProductAvailability: (productId: string) => void;
}

const SetaraSessionContext = createContext<SetaraSessionContextValue | null>(null);

const cashierSelectionKey = 'setara_cashier_selected_session';
const sessionIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

// Restore only the session ID for this tab and login. Core supplies the draft and ticket.
function createCashierStore(authenticatedAt?: string) {
  let snapshot: SyncedSetaraState | undefined;
  const listeners = new Set<() => void>();
  function read() {
    if (snapshot) return snapshot;
    const initial = getServerSyncedStateSnapshot();
    snapshot = { ...initial, messages: [], draft: { ...initial.draft, orderNumber: '—' } };
    if (authenticatedAt && typeof window !== 'undefined') {
      try {
        const saved = window.sessionStorage.getItem(cashierSelectionKey);
        if (saved) {
          const { login, sessionId } = JSON.parse(saved);
          if (login === authenticatedAt && typeof sessionId === 'string' && sessionIdPattern.test(sessionId)) {
            snapshot = { ...snapshot, sessionId };
          }
        }
      } catch {
        // A blocked or invalid sessionStorage entry leaves the picker available.
      }
    }
    return snapshot;
  }
  return {
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    read,
    save(next: SyncedSetaraState) {
      const previousId = read().sessionId;
      if (authenticatedAt && previousId !== next.sessionId) {
        try {
          if (sessionIdPattern.test(next.sessionId)) {
            window.sessionStorage.setItem(cashierSelectionKey, JSON.stringify({
              login: authenticatedAt,
              sessionId: next.sessionId,
            }));
          } else {
            window.sessionStorage.removeItem(cashierSelectionKey);
          }
        } catch {
          // Keep the selected session usable in memory.
        }
      }
      snapshot = next;
      listeners.forEach(fn => fn());
    },
  };
}

const customerStore = {
  read: getSyncedStateSnapshot,
  subscribe: subscribeToSyncedStateStore,
  save: saveAndBroadcastSyncedState,
};

export function SetaraSessionProvider({ children }: { children: ReactNode }) {
  const path = usePathname();
  const login = useSyncExternalStore(
    subscribeToCashierSession, getCashierSessionSnapshot, getCashierSessionServerSnapshot
  );
  const cashier = path === '/kasir' && process.env.NEXT_PUBLIC_SETARA_MODE === 'live';
  const key = cashier ? login?.authenticatedAt ?? 'login' : 'customer';
  return (
    <SessionProvider
      key={key}
      cashier={cashier}
      cashierLoginAt={cashier ? login?.authenticatedAt : undefined}
      active={cashier ? !!login : path === '/pelanggan'}
    >
      {children}
    </SessionProvider>
  );
}

function SessionProvider({ children, cashier, cashierLoginAt, active }: {
  children: ReactNode; cashier: boolean; cashierLoginAt?: string; active: boolean;
}) {
  const { isOnline, justReconnected } = useNetworkStatus();
  const adapter = useMemo(() => createSetaraAdapter(), []);
  const store = useMemo(
    () => cashier ? createCashierStore(cashierLoginAt) : customerStore,
    [cashier, cashierLoginAt]
  );
  const state = useSyncExternalStore(store.subscribe, store.read, getServerSyncedStateSnapshot);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [apiError, setApiError] = useState<ApiErrorState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const lastFailedActionRef = useRef<RetryAction | null>(null);

  const showToast = useCallback((text: string, tone: 'ok' | 'warn' = 'ok') => {
    setToast({ id: createId('toast'), text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3400);
  }, []);

  const commitState = useCallback(
    (next: SyncedSetaraState) => {
      adapter.syncProducts(next.products);
      store.save(next);
    },
    [adapter, store]
  );

  // Keep the adapter's catalog aligned with the current external-store snapshot.
  useEffect(() => {
    adapter.syncProducts(state.products);
  }, [adapter, state.products]);

  // Product catalog can connect to Core API independently from the mock order/AI flow.
  const coreApiBaseUrl = process.env.NEXT_PUBLIC_CORE_API_URL?.trim() ?? '';
  const isCoreCatalogLive =
    (process.env.NEXT_PUBLIC_SETARA_CATALOG_MODE ?? 'mock').toLowerCase() === 'live';

  useEffect(() => {
    if (!isCoreCatalogLive || !coreApiBaseUrl) return;

    let isCurrent = true;
    const loadCatalog = async () => {
      try {
        const products = await fetchCoreCatalogProducts(coreApiBaseUrl);
        if (!isCurrent) return;

        if (products.length === 0) {
          showToast('Katalog Backend kosong. Katalog lokal tetap ditampilkan.', 'warn');
          return;
        }

        const current = store.read();
        store.save({
          ...current,
          products,
          updatedAt: new Date().toISOString(),
        });
        showToast(`${products.length} produk berhasil dimuat dari Core API.`);
      } catch (error) {
        if (!isCurrent) return;
        const detail = error instanceof Error ? error.message : 'Periksa koneksi Backend.';
        showToast(`Gagal memuat katalog Backend: ${detail}`, 'warn');
      }
    };

    void loadCatalog();
    return () => {
      isCurrent = false;
    };
  }, [coreApiBaseUrl, isCoreCatalogLive, showToast, store]);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const setOfflineError = useCallback((actionLabel: string) => {
    setApiError({
      code: 'API_TIMEOUT',
      title: 'Tidak ada koneksi internet',
      message: `${actionLabel} belum dapat dikirim karena perangkat sedang offline. Pesanan yang sudah ada tetap aman.`,
      recoverable: true,
    });
  }, []);

  const api = useMemo(() => createSessionApiClient(coreApiBaseUrl), [coreApiBaseUrl]);
  const live = adapter.mode === 'live';
  const busy = isMutating || isProcessing || isApproving;
  const code = live ? sessionCode(state.sessionId) : '';

  const selectSession = useCallback((id: string) => {
    if (busy) return;
    const fresh = createFreshSyncedState(state.products, state.history);
    if (cashier) {
      fresh.messages = [];
      fresh.draft.orderNumber = '—';
      if (id) fresh.sessionId = id;
    }
    commitState(fresh);
    setApiError(null);
    setSyncError(null);
    lastFailedActionRef.current = null;
  }, [busy, cashier, commitState, state.history, state.products]);

  useEffect(() => {
    if (!active || !code || !isOnline || busy || state.ticket) return;
    let stopped = false;
    let timer: number;
    async function poll() {
      try {
        const next = await pollLiveState(api, state, cashier ? 'barista' : 'customer');
        if (stopped || store.read() !== state) return;
        setSyncError(null);
        if (next !== state) {
          if (next.draft.orderVersionId !== state.draft.orderVersionId) {
            lastFailedActionRef.current = null;
            setApiError(null);
          }
          commitState(next);
        }
      } catch (error) {
        if (stopped || store.read() !== state) return;
        if (error instanceof SessionUnavailableError) {
          selectSession('');
          setSyncError(cashier ? `${error.message} Pilih sesi lain.` : error.message);
          stopped = true;
          return;
        }
        setSyncError('Sesi belum tersinkron. Mencoba lagi secara otomatis.');
      } finally {
        if (!stopped) timer = window.setTimeout(poll, 1500);
      }
    }
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [active, api, busy, cashier, code, commitState, isOnline, selectSession, state, store]);

  const startNewSession = useCallback(async () => {
    if (busy) return;
    if (!cashier && code && !state.ticket) {
      if (!window.confirm('Tutup sesi ini dan batalkan pesanan yang belum disetujui kedua pihak?')) return;
      setIsMutating(true);
      try {
        await api.closeSession(state.sessionId, 'customer');
      } catch {
        showToast('Sesi belum berhasil ditutup. Coba lagi.', 'warn');
        return;
      } finally {
        setIsMutating(false);
      }
    }
    selectSession('');
    showToast(cashier ? 'Pilih sesi pelanggan dari antrean.' : 'Sesi pesanan baru dimulai.');
  }, [api, busy, cashier, code, selectSession, showToast, state.sessionId, state.ticket]);

  const clearHistory = useCallback(() => {
    commitState({
      ...state,
      history: [],
      updatedAt: new Date().toISOString(),
    });
    showToast('Riwayat tiket berhasil dihapus.');
  }, [commitState, showToast, state]);

  const submitCustomerInput = useCallback(
    async (rawText: string, inputMode: 'voice' | 'text'): Promise<boolean> => {
      if (isProcessing || state.ticket) return false;

      if (!isOnline) {
        lastFailedActionRef.current = { type: 'submitCustomerInput', rawText, inputMode };
        setOfflineError('Pesanan baru');
        return false;
      }

      setIsProcessing(true);
      setApiError(null);
      lastFailedActionRef.current = null;

      try {
        adapter.syncProducts(state.products);
        const result = await adapter.sendCustomerInput({
          sessionId: state.sessionId,
          rawText,
          inputMode,
          currentDraft: state.draft,
        });

        commitState({
          ...state,
          sessionId: result.sessionId ?? state.sessionId,
          messages: [...state.messages, result.customerMessage, result.agentMessage],
          draft: result.draft,
          revisionAlert: result.previousApprovalInvalidated
            ? `Pesanan diperbarui ke v${result.draft.version}. Mohon periksa kembali sebelum menyetujui.`
            : state.revisionAlert,
          updatedAt: new Date().toISOString(),
        });
        return true;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Permintaan tidak dapat diproses oleh server atau asisten.';
        lastFailedActionRef.current = { type: 'submitCustomerInput', rawText, inputMode };
        setApiError({
          code: 'API_TIMEOUT',
          title: 'Gagal memproses pesanan',
          message: `${message} Gunakan tombol Coba lagi atau pilih item manual dari tab Menu.`,
          recoverable: true,
        });
        return false;
      } finally {
        setIsProcessing(false);
      }
    },
    [adapter, commitState, isOnline, isProcessing, setOfflineError, state]
  );

  const applyRevision = useCallback(
    async (
      changes: RevisionChange[],
      actor: 'customer' | 'cashier',
      revisionNote?: string,
      toastText?: string,
      extraMessageText?: string
    ) => {
      if (isMutating || state.ticket) return;

      if (!isOnline) {
        lastFailedActionRef.current = {
          type: 'applyRevision', changes, actor, revisionNote, toastText, extraMessageText,
        };
        setOfflineError('Perubahan pesanan');
        return;
      }

      setIsMutating(true);
      setApiError(null);
      lastFailedActionRef.current = null;

      try {
        adapter.syncProducts(state.products);
        const result = await adapter.reviseDraft({
          sessionId: state.sessionId,
          draft: state.draft,
          expectedVersion: state.draft.version,
          changes,
          actor,
          revisionNote,
        });

        const nextMessages = extraMessageText
          ? [
              ...state.messages,
              {
                id: createId('msg'),
                role: actor,
                inputMode:
                  actor === 'cashier' ? ('quick_reply' as const) : ('menu' as const),
                content: extraMessageText,
                timestamp: new Date().toISOString(),
                highlightType:
                  actor === 'cashier' && result.previousApprovalInvalidated
                    ? ('revision' as const)
                    : undefined,
              },
            ]
          : state.messages;

        commitState({
          ...state,
          sessionId: result.sessionId ?? state.sessionId,
          messages: nextMessages,
          draft: result.draft,
          revisionAlert: result.previousApprovalInvalidated
            ? `${
                actor === 'cashier' ? 'Kasir merevisi draft' : 'Anda mengubah pesanan'
              } menjadi v${result.draft.version}. Silakan setujui ulang.`
            : state.revisionAlert,
          updatedAt: new Date().toISOString(),
        });

        if (toastText) showToast(toastText);
      } catch (err) {
        lastFailedActionRef.current = {
          type: 'applyRevision', changes, actor, revisionNote, toastText, extraMessageText,
        };
        setApiError({
          code: 'VERSION_CONFLICT',
          title: 'Perubahan belum tersimpan',
          message:
            err instanceof Error
              ? err.message
              : 'Terjadi kendala saat menyimpan perubahan ke server.',
          recoverable: true,
        });
      } finally {
        setIsMutating(false);
      }
    },
    [adapter, commitState, isMutating, isOnline, setOfflineError, showToast, state]
  );

  const selectClarificationOption = useCallback(
    async (messageId: string, promptId: string, option: ClarificationOption) => {
      if (!option.meta || state.ticket) return;

      if (!isOnline) {
        lastFailedActionRef.current = {
          type: 'selectClarificationOption', messageId, promptId, option,
        };
        setOfflineError('Pilihan klarifikasi');
        return;
      }

      const updatedMessages = state.messages.map((msg) => {
        if (msg.id !== messageId || !msg.clarifications) return msg;
        return {
          ...msg,
          clarifications: msg.clarifications.map((clr) =>
            clr.id === promptId
              ? { ...clr, resolved: true, selectedOptionId: option.id }
              : clr
          ),
        };
      });

      const {
        kind,
        targetItemId,
        groupId,
        choiceId,
        fulfillment,
        replacementProductId,
      } = option.meta;

      let change: RevisionChange | null = null;
      if (kind === 'modifier' && targetItemId && groupId && choiceId) {
        change = { type: 'set_modifier', itemId: targetItemId, groupId, choiceId };
      } else if (kind === 'fulfillment' && fulfillment) {
        change = { type: 'set_fulfillment', fulfillment };
      } else if (kind === 'replace_item' && targetItemId && replacementProductId) {
        change = { type: 'replace_item', itemId: targetItemId, replacementProductId };
      } else if (kind === 'remove_item' && targetItemId) {
        change = { type: 'remove_item', itemId: targetItemId };
      }

      if (!change) return;

      setIsMutating(true);
      setApiError(null);
      lastFailedActionRef.current = null;

      try {
        adapter.syncProducts(state.products);
        const result = await adapter.reviseDraft({
          sessionId: state.sessionId,
          draft: state.draft,
          expectedVersion: state.draft.version,
          changes: [change],
          actor: 'customer',
          revisionNote: `Memilih ${option.label}`,
        });

        commitState({
          ...state,
          sessionId: result.sessionId ?? state.sessionId,
          messages: updatedMessages,
          draft: result.draft,
          revisionAlert: result.previousApprovalInvalidated
            ? `Pesanan diperbarui ke v${result.draft.version}. Silakan tinjau ulang.`
            : state.revisionAlert,
          updatedAt: new Date().toISOString(),
        });

        showToast(`Pilihan "${option.label}" diterapkan.`);
      } catch (err) {
        lastFailedActionRef.current = {
          type: 'selectClarificationOption', messageId, promptId, option,
        };
        setApiError({
          code: 'API_TIMEOUT',
          title: 'Gagal menyimpan pilihan klarifikasi',
          message:
            err instanceof Error
              ? err.message
              : 'Server tidak merespons. Silakan coba lagi.',
          recoverable: true,
        });
      } finally {
        setIsMutating(false);
      }
    },
    [adapter, commitState, isOnline, setOfflineError, showToast, state]
  );

  const addProductFromCatalog = useCallback(
    async (
      product: Product,
      quantity: number,
      modifiers: SelectedModifier[],
      note?: string
    ) => {
      const label = `Menambahkan ${quantity}× ${product.name}${
        modifiers.length > 0
          ? ` (${modifiers.map((m) => m.choiceLabel).join(', ')})`
          : ''
      }${note ? ` — Catatan: ${note}` : ''}.`;

      await applyRevision(
        [
          {
            type: 'add_item',
            productId: product.id,
            quantity,
            modifiers,
            note,
          },
        ],
        'customer',
        `Menambahkan ${quantity}× ${product.name}`,
        `${quantity}× ${product.name} ditambahkan.`,
        label
      );
    },
    [applyRevision]
  );

  const approveByCustomer = useCallback(async () => {
    if (isApproving || state.ticket) return;

    if (!isOnline) {
      lastFailedActionRef.current = { type: 'approveByCustomer' };
      setOfflineError('Persetujuan pesanan');
      return;
    }

    setIsApproving(true);
    setApiError(null);
    lastFailedActionRef.current = null;

    try {
      const idempotencyKey = createIdempotencyKey(
        state.draft.orderId,
        state.draft.version
      );
      const result = await adapter.confirmByCustomer({
        draft: state.draft,
        idempotencyKey,
      });

      const nextMessages = result.ticket
        ? state.messages
        : [
            ...state.messages,
            {
              id: createId('msg'),
              role: 'agent' as const,
              inputMode: 'text' as const,
              content: `Konfirmasi pelanggan untuk v${result.draft.version} tercatat. Menunggu persetujuan kasir.`,
              timestamp: new Date().toISOString(),
              highlightType: 'info' as const,
            },
          ];

      commitState({
        ...state,
        messages: nextMessages,
        draft: result.draft,
        ticket: result.ticket,
        history: result.ticket
          ? appendTicketToHistory(state.history, result.ticket)
          : state.history,
        revisionAlert: null,
        updatedAt: new Date().toISOString(),
      });

      if (result.ticket) {
        showToast(`Tiket ${result.ticket.ticketNumber} diterbitkan.`);
      } else {
        showToast(`Pesanan v${result.draft.version} dikonfirmasi.`);
      }
    } catch (err) {
      lastFailedActionRef.current = { type: 'approveByCustomer' };
      setApiError({
        code: 'API_TIMEOUT',
        title: 'Gagal mengirim konfirmasi pesanan',
        message:
          err instanceof Error
            ? err.message
            : 'Sistem tidak sempat menyimpan konfirmasi. Silakan tekan Coba lagi.',
        recoverable: true,
      });
    } finally {
      setIsApproving(false);
    }
  }, [adapter, commitState, isApproving, isOnline, setOfflineError, showToast, state]);

  const approveByCashier = useCallback(async () => {
    if (isApproving || state.ticket) return;

    if (!isOnline) {
      lastFailedActionRef.current = { type: 'approveByCashier' };
      setOfflineError('Persetujuan kasir');
      return;
    }

    setIsApproving(true);
    setApiError(null);
    lastFailedActionRef.current = null;

    try {
      const result = await adapter.approveByCashierSimulation({
        draft: state.draft,
      });

      const nextMessages = result.ticket
        ? state.messages
        : [
            ...state.messages,
            {
              id: createId('msg'),
              role: 'cashier' as const,
              inputMode: 'quick_reply' as const,
              content: `Pesanan v${state.draft.version} sudah saya periksa. Silakan tekan Setujui Pesanan di layar Anda untuk menerbitkan tiket.`,
              timestamp: new Date().toISOString(),
            },
          ];

      commitState({
        ...state,
        messages: nextMessages,
        draft: result.draft,
        ticket: result.ticket,
        history: result.ticket
          ? appendTicketToHistory(state.history, result.ticket)
          : state.history,
        updatedAt: new Date().toISOString(),
      });

      if (result.ticket) {
        showToast(`Tiket ${result.ticket.ticketNumber} diterbitkan!`);
      } else {
        showToast(`Kasir menyetujui v${result.draft.version}.`);
      }
    } catch (err) {
      lastFailedActionRef.current = { type: 'approveByCashier' };
      setApiError({
        code: 'API_TIMEOUT',
        title: 'Gagal mengirim persetujuan kasir',
        message: err instanceof Error ? err.message : 'Silakan tekan Coba lagi.',
        recoverable: true,
      });
    } finally {
      setIsApproving(false);
    }
  }, [adapter, commitState, isApproving, isOnline, setOfflineError, showToast, state]);

  const retryLastError = useCallback(() => {
    if (!isOnline) {
      setOfflineError('Permintaan');
      return;
    }

    const retryAction = lastFailedActionRef.current;
    if (!retryAction) {
      setApiError(null);
      return;
    }

    lastFailedActionRef.current = null;

    switch (retryAction.type) {
      case 'submitCustomerInput':
        void submitCustomerInput(retryAction.rawText, retryAction.inputMode);
        break;
      case 'applyRevision':
        void applyRevision(
          retryAction.changes,
          retryAction.actor,
          retryAction.revisionNote,
          retryAction.toastText,
          retryAction.extraMessageText
        );
        break;
      case 'selectClarificationOption':
        void selectClarificationOption(
          retryAction.messageId,
          retryAction.promptId,
          retryAction.option
        );
        break;
      case 'approveByCustomer':
        void approveByCustomer();
        break;
      case 'approveByCashier':
        void approveByCashier();
        break;
    }
  }, [
    isOnline,
    setOfflineError,
    submitCustomerInput,
    applyRevision,
    selectClarificationOption,
    approveByCustomer,
    approveByCashier,
  ]);

  const sendCashierQuickReply = useCallback(
    async (text: string) => {
      if (!isOnline) {
        setOfflineError('Pesan balasan kasir');
        return;
      }
      if (live) {
        if (!code || state.ticket || busy) return;
        setIsMutating(true);
        try {
          await api.postMessage(state.sessionId, 'barista', { type: 'text', body: text });
          showToast('Pesan terkirim.');
        } catch {
          showToast('Pesan gagal terkirim. Coba lagi.', 'warn');
        } finally {
          setIsMutating(false);
        }
        return;
      }
      commitState({
        ...state,
        messages: [
          ...state.messages,
          {
            id: createId('msg'),
            role: 'cashier',
            inputMode: 'quick_reply',
            content: text,
            timestamp: new Date().toISOString(),
          },
        ],
        updatedAt: new Date().toISOString(),
      });
      showToast('Pesan terkirim ke layar pelanggan.');
    },
    [api, busy, code, commitState, isOnline, live, setOfflineError, showToast, state]
  );

  const toggleProductAvailability = useCallback(
    (productId: string) => {
      if (!isOnline) {
        setOfflineError('Perubahan status stok');
        return;
      }
      const target = state.products.find((p) => p.id === productId);
      if (!target) return;
      const nextProducts = state.products.map((p) =>
        p.id === productId ? { ...p, available: !p.available } : p
      );

      commitState({
        ...state,
        products: nextProducts,
        updatedAt: new Date().toISOString(),
      });

      showToast(
        `${target.name}: ${!target.available ? 'Tersedia' : 'Stok Habis'}.`,
        !target.available ? 'ok' : 'warn'
      );
    },
    [commitState, isOnline, setOfflineError, showToast, state]
  );

  const value: SetaraSessionContextValue = {
    state,
    selectSession,
    sessionCode: code,
    syncError,
    isOnline,
    justReconnected,
    isProcessing,
    isMutating,
    isApproving,
    apiError,
    toast,
    showToast,
    dismissToast: () => setToast(null),
    clearApiError: () => setApiError(null),
    retryLastError,
    dismissRevisionAlert: () => commitState({ ...state, revisionAlert: null }),
    startNewSession,
    clearHistory,
    submitCustomerInput,
    applyRevision,
    selectClarificationOption,
    addProductFromCatalog,
    approveByCustomer,
    approveByCashier,
    sendCashierQuickReply,
    toggleProductAvailability,
  };

  return (
    <SetaraSessionContext.Provider value={value}>
      {children}
    </SetaraSessionContext.Provider>
  );
}

export function useSetaraSession(): SetaraSessionContextValue {
  const ctx = useContext(SetaraSessionContext);
  if (!ctx) {
    throw new Error('useSetaraSession must be used within SetaraSessionProvider');
  }
  return ctx;
}
