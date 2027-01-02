'use client';

import { useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { CashierLoginView } from '@/components/CashierLoginView';
import {
  getCashierSessionServerSnapshot,
  getCashierSessionSnapshot,
  subscribeToCashierSession,
  signOutCashier,
} from '@/services/setaraAuth';
import { CashierPage } from '@/views/CashierPage';
import { useSetaraSession } from '@/context/SetaraSessionContext';

const subscribeToClientReady = () => () => {};
const getClientReadySnapshot = () => true;
const getServerReadySnapshot = () => false;

export default function KasirRoutePage() {
  const router = useRouter();
  const cashierSession = useSyncExternalStore(
    subscribeToCashierSession,
    getCashierSessionSnapshot,
    getCashierSessionServerSnapshot
  );
  const isAuthChecked = useSyncExternalStore(
    subscribeToClientReady,
    getClientReadySnapshot,
    getServerReadySnapshot
  );

  const {
    state,
    sessionCode,
    isOnline,
    justReconnected,
    isMutating,
    isApproving,
    apiError,
    toast,
    dismissToast,
    clearApiError,
    retryLastError,
    startNewSession,
    sendCashierQuickReply,
    applyRevision,
    approveByCashier,
    toggleProductAvailability,
    clearHistory,
    showToast,
  } = useSetaraSession();


  if (!isAuthChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4 text-ink">
        <div className="nb-card-sm rounded-xl bg-surface px-5 py-3 text-sm font-extrabold">
          Memuat konsol kasir…
        </div>
      </div>
    );
  }

  if (!cashierSession) {
    return (
      <CashierLoginView
        isOnline={isOnline}
        onBackToPortal={() => router.push('/')}
        onSuccess={(session) => {
          showToast(`Selamat bertugas, ${session.displayName}.`);
        }}
      />
    );
  }

  return (
    <CashierPage
      key={state.sessionId}
      liveSession={process.env.NEXT_PUBLIC_SETARA_MODE === 'live' ? sessionCode : undefined}
      products={state.products}
      messages={state.messages}
      draft={state.draft}
      ticket={state.ticket}
      history={state.history}
      cashierName={cashierSession.displayName}
      isMutating={isMutating}
      isApproving={isApproving}
      isOnline={isOnline}
      justReconnected={justReconnected}
      apiError={apiError}
      toast={toast}
      onDismissToast={dismissToast}
      onClearApiError={clearApiError}
      onRetryError={retryLastError}
      onNavigate={(route) => router.push(route)}
      onNewSession={startNewSession}
      onSendQuickReply={sendCashierQuickReply}
      onApplyCashierRevision={(changes, note, toastText) =>
        applyRevision(
          changes,
          'cashier',
          note,
          toastText,
          `${note} — mohon tinjau dan setujui ulang versi terbaru.`
        )
      }
      onApproveByCashier={approveByCashier}
      onToggleProductAvailability={toggleProductAvailability}
      onClearHistory={clearHistory}
      onLogoutCashier={() => {
        signOutCashier();
      }}
    />
  );
}
