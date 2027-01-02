'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { CustomerPage } from '@/views/CustomerPage';
import { useSetaraSession } from '@/context/SetaraSessionContext';
import { ensureGuestToken, isSetaraAuthLiveMode } from '@/services/setaraAuth';

export default function PelangganRoutePage() {
  const router = useRouter();
  const {
    state,
    sessionCode,
    syncError,
    isOnline,
    justReconnected,
    isProcessing,
    isMutating,
    isApproving,
    apiError,
    toast,
    showToast,
    dismissToast,
    clearApiError,
    retryLastError,
    dismissRevisionAlert,
    startNewSession,
    submitCustomerInput,
    selectClarificationOption,
    addProductFromCatalog,
    applyRevision,
    approveByCustomer,
  } = useSetaraSession();

  const authLiveMode = isSetaraAuthLiveMode();
  const coreApiBaseUrl = process.env.NEXT_PUBLIC_CORE_API_URL?.trim() ?? '';

  useEffect(() => {
    if (!authLiveMode || !coreApiBaseUrl) return;

    let isCurrent = true;
    void ensureGuestToken(coreApiBaseUrl).catch((error: unknown) => {
      if (!isCurrent) return;
      const detail = error instanceof Error ? error.message : 'Silakan coba lagi.';
      showToast(`Autentikasi customer ke Backend gagal: ${detail}`, 'warn');
    });

    return () => {
      isCurrent = false;
    };
  }, [authLiveMode, coreApiBaseUrl, showToast]);

  return (
    <CustomerPage
      sessionCode={sessionCode}
      syncError={syncError}
      products={state.products}
      messages={state.messages}
      draft={state.draft}
      ticket={state.ticket}
      history={state.history}
      revisionAlert={state.revisionAlert}
      isProcessing={isProcessing}
      isMutating={isMutating}
      isApproving={isApproving}
      isOnline={isOnline}
      justReconnected={justReconnected}
      apiError={apiError}
      toast={toast}
      onDismissToast={dismissToast}
      onClearApiError={clearApiError}
      onRetryError={retryLastError}
      onDismissRevisionAlert={dismissRevisionAlert}
      onNavigate={(route) => router.push(route)}
      onNewSession={startNewSession}
      onCustomerSubmit={submitCustomerInput}
      onSelectClarificationOption={selectClarificationOption}
      onAddProduct={addProductFromCatalog}
      onApplyRevision={(changes, note, toastText) =>
        applyRevision(changes, 'customer', note, toastText)
      }
      onApproveOrder={approveByCustomer}
      onSttErrorToast={(msg) => showToast(msg.slice(0, 64), 'warn')}
    />
  );
}
