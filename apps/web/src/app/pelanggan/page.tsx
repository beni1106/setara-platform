'use client';

import { useRouter } from 'next/navigation';
import { CustomerPage } from '@/views/CustomerPage';
import { useSetaraSession } from '@/context/SetaraSessionContext';

export default function PelangganRoutePage() {
  const router = useRouter();
  const {
    state,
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

  return (
    <CustomerPage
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
