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

export function SetaraSessionProvider({ children }: { children: ReactNode }) {
  const { isOnline, justReconnected } = useNetworkStatus();
  const adapter = useMemo(() => createSetaraAdapter(), []);

  // Persisted state is an external store so SSR hydration stays deterministic.
  const state = useSyncExternalStore(
    subscribeToSyncedStateStore,
    getSyncedStateSnapshot,
    getServerSyncedStateSnapshot
  );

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
      saveAndBroadcastSyncedState(next);
    },
    [adapter]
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

        const current = getSyncedStateSnapshot();
        saveAndBroadcastSyncedState({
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
  }, [coreApiBaseUrl, isCoreCatalogLive, showToast]);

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

  const startNewSession = useCallback(() => {
    const fresh = createFreshSyncedState(state.products, state.history);
    commitState(fresh);
    setApiError(null);
    lastFailedActionRef.current = null;
    showToast('Sesi pesanan baru dimulai.');
  }, [commitState, showToast, state.history, state.products]);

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
          draft: state.draft,
          expectedVersion: state.draft.version,
          changes: [change],
          actor: 'customer',
          revisionNote: `Memilih ${option.label}`,
        });

        commitState({
          ...state,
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
    (text: string) => {
      if (!isOnline) {
        setOfflineError('Pesan balasan kasir');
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
    [commitState, isOnline, setOfflineError, showToast, state]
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
