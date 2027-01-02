'use client';

import { type CSSProperties, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  History,
  LogOut,
  MessageSquareText,
  Minus,
  PackageCheck,
  PackageX,
  Plus,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Send,
  ShoppingBag,
  Trash2,
  User,
  UtensilsCrossed,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { ApiErrorBanner, NetworkStatusBanner } from '../components/NetworkStatusBanner';
import { MobileBottomNav } from '../components/MobileBottomNav';
import { CashierSessionPicker } from '../components/CashierSessionPicker';
import { OrderHistoryList } from '../components/OrderHistoryList';
import { ProductImage } from '../components/ProductImage';
import { TicketIssuedOverlay } from '../components/TicketIssuedOverlay';
import { CATEGORY_LABELS } from '../data/seedCatalog';
import { useScrollDirection } from '../hooks/useScrollDirection';
import {
  ApiErrorState,
  AppRoute,
  FulfillmentType,
  OrderDraft,
  OrderItem,
  OrderTicket,
  Product,
  RevisionChange,
  SessionMessage,
} from '../types/setara';
import { cn, formatRupiah, formatTimeID } from '../utils/format';

type CashierTab = 'queue' | 'stock' | 'history';

interface CashierPageProps {
  liveSession?: string;
  products: Product[];
  messages: SessionMessage[];
  draft: OrderDraft;
  ticket: OrderTicket | null;
  history: OrderTicket[];
  cashierName?: string;
  isMutating: boolean;
  isApproving: boolean;
  isOnline: boolean;
  justReconnected: boolean;
  apiError: ApiErrorState | null;
  toast: { id: string; text: string; tone: 'ok' | 'warn' } | null;
  onDismissToast: () => void;
  onClearApiError: () => void;
  onRetryError?: () => void;
  onNavigate: (route: AppRoute) => void;
  onNewSession: () => void;
  onSendQuickReply: (text: string) => void;
  onApplyCashierRevision: (
    changes: RevisionChange[],
    note: string,
    toastText?: string
  ) => Promise<void>;
  onApproveByCashier: () => Promise<void>;
  onToggleProductAvailability: (productId: string) => void;
  onClearHistory: () => void;
  onLogoutCashier?: () => void;
}

// 5 quick-reply groups directly from SETARA v1.1 Blueprint Section 3B
const QUICK_REPLY_PRESETS: Array<{ category: string; text: string }> = [
  {
    category: 'Tanya Ulang',
    text: 'Maaf, bisa diulangi lagi pesanannya atau ketikkan nama menunya?',
  },
  {
    category: 'Item Habis',
    text: 'Maaf, salah satu menu yang Anda minta saat ini sedang habis.',
  },
  {
    category: 'Pilih Alternatif',
    text: 'Menu yang diminta habis. Apakah mau diganti ke Banana Bread atau Matcha Latte?',
  },
  {
    category: 'Konfirmasi Detail',
    text: 'Mohon konfirmasi ukuran, tingkat gula/pedas, dan dine-in atau takeaway di layar Anda.',
  },
  {
    category: 'Pesan Khusus',
    text: 'Baik, catatan khusus Anda sudah saya baca dan sedang disiapkan.',
  },
];

export function CashierPage({
  liveSession,
  products,
  messages,
  draft,
  ticket,
  history,
  cashierName,
  isMutating,
  isApproving,
  isOnline,
  justReconnected,
  apiError,
  toast,
  onDismissToast,
  onClearApiError,
  onRetryError,
  onNavigate,
  onNewSession,
  onSendQuickReply,
  onApplyCashierRevision,
  onApproveByCashier,
  onToggleProductAvailability,
  onClearHistory,
  onLogoutCashier,
}: CashierPageProps) {
  const [activeTab, setActiveTab] = useState<CashierTab>('queue');
  const [customReply, setCustomReply] = useState('');
  const [isTranscriptOpen, setIsTranscriptOpen] = useState(false);
  const isBottomNavHidden = useScrollDirection({ resetKey: activeTab });
  const canReply = isOnline && !ticket && !isMutating && !isApproving && liveSession !== '';

  const handleSendCustom = () => {
    const trimmed = customReply.trim();
    if (!trimmed || !canReply) return;
    onSendQuickReply(trimmed);
    setCustomReply('');
  };

  const hasItems = draft.items.length > 0;
  const hasUnavailable = draft.items.some((i) => i.status === 'unavailable');
  const hasNeedsConfirmation = draft.items.some(
    (i) => i.status === 'needs_confirmation'
  );
  const needsFulfillment = hasItems && draft.fulfillment === 'unset';
  const customerApprovedCurrent = draft.customerApprovedVersion === draft.version;
  const cashierApprovedCurrent = draft.cashierApprovedVersion === draft.version;

  const canCashierApprove =
    hasItems &&
    !hasUnavailable &&
    !hasNeedsConfirmation &&
    !needsFulfillment &&
    !cashierApprovedCurrent &&
    !isMutating &&
    !isApproving &&
    isOnline;

  const lastCustomerMsg = [...messages]
    .reverse()
    .find((m) => m.role === 'customer');

  const statusMeta = ticket
    ? { label: 'Tiket terbit', icon: CheckCircle2, bg: 'bg-status-ok-solid' }
    : !hasItems
    ? { label: 'Menunggu pesanan', icon: Clock, bg: 'bg-surface-subtle' }
    : hasUnavailable
    ? { label: 'Stok habis', icon: XCircle, bg: 'bg-status-err-solid' }
    : hasNeedsConfirmation || needsFulfillment
    ? { label: 'Perlu dikonfirmasi', icon: AlertTriangle, bg: 'bg-highlight' }
    : cashierApprovedCurrent && !customerApprovedCurrent
    ? { label: 'Menunggu pelanggan', icon: Clock, bg: 'bg-highlight-soft' }
    : { label: 'Siap disetujui', icon: CheckCircle2, bg: 'bg-status-ok-solid' };

  const StatusIcon = statusMeta.icon;

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip text-ink">
      {/* Dedicated Deaf Cashier Console Top Bar */}
      <header className="sticky top-0 z-30 border-b-2 border-ink bg-canvas/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 md:h-16 md:gap-8 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            title="Pilih halaman peran"
            className="inline-flex min-h-[40px] items-center rounded-lg border-2 border-ink bg-status-ok-solid px-3.5 py-1 font-display text-base font-extrabold tracking-tight text-ink shadow-[2px_2px_0_#111111] whitespace-nowrap shrink-0 cursor-pointer md:text-lg"
          >
            SETARA
          </button>

          <nav
            aria-label="Navigasi kasir"
            className="hidden items-center rounded-lg border-2 border-ink bg-surface p-0.5 shadow-[2px_2px_0_#111111] md:inline-flex"
          >
            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              aria-current={activeTab === 'queue' ? 'page' : undefined}
              className={cn(
                'min-h-[38px] rounded-md px-3.5 py-1.5 text-sm font-bold whitespace-nowrap cursor-pointer sm:px-4',
                activeTab === 'queue'
                  ? 'bg-ink text-canvas'
                  : 'text-ink hover:bg-surface-subtle'
              )}
            >
              Antrean
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('stock')}
              aria-current={activeTab === 'stock' ? 'page' : undefined}
              className={cn(
                'min-h-[38px] rounded-md px-3 py-1.5 text-sm font-bold whitespace-nowrap cursor-pointer sm:px-4',
                activeTab === 'stock'
                  ? 'bg-ink text-canvas'
                  : 'text-ink hover:bg-surface-subtle'
              )}
            >
              Stok
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              aria-current={activeTab === 'history' ? 'page' : undefined}
              className={cn(
                'min-h-[38px] rounded-md px-3 py-1.5 text-sm font-bold whitespace-nowrap cursor-pointer sm:px-4',
                activeTab === 'history'
                  ? 'bg-ink text-canvas'
                  : 'text-ink hover:bg-surface-subtle'
              )}
            >
              Riwayat
              {history.length > 0 && (
                <span
                  className={cn(
                    'ml-1.5 font-mono text-xs tabular-nums',
                    activeTab === 'history' ? 'text-highlight' : 'text-accent'
                  )}
                >
                  {history.length}
                </span>
              )}
            </button>
          </nav>

          <button
            type="button"
            onClick={() => {
              onNewSession();
              setActiveTab('queue');
            }}
            className="nb-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-surface px-3.5 py-1.5 text-sm font-bold text-ink whitespace-nowrap shrink-0 hover:bg-surface-subtle cursor-pointer"
          >
            <RotateCcw className="h-4 w-4 shrink-0" strokeWidth={2.3} aria-hidden="true" />
            <span className="hidden sm:inline">Sesi Baru</span>
            <span className="sm:hidden">Baru</span>
          </button>
        </div>
      </header>

      <MobileBottomNav
        ariaLabel="Navigasi bawah kasir"
        items={[
          { id: 'queue', label: 'Antrean', icon: ClipboardList },
          { id: 'stock', label: 'Stok', icon: PackageCheck },
          {
            id: 'history',
            label: 'Riwayat',
            icon: History,
            badgeCount: history.length,
          },
        ]}
        activeId={activeTab}
        onSelect={setActiveTab}
        isHidden={isBottomNavHidden}
        accentTone="mint"
      />

      <NetworkStatusBanner
        isOnline={isOnline}
        justReconnected={justReconnected}
      />

      <TicketIssuedOverlay ticket={ticket} />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-[calc(76px+env(safe-area-inset-bottom))] pt-3.5 sm:px-6 sm:pt-4 md:pb-6 lg:px-8">
        {apiError && (
          <ApiErrorBanner
            error={apiError}
            isRetrying={isMutating || isApproving}
            onRetry={isOnline ? onRetryError : undefined}
            onDismiss={onClearApiError}
          />
        )}

        {(isMutating || isApproving) && (
          <div
            role="status"
            aria-live="polite"
            className="nb-card-sm mb-4 flex items-center gap-2 rounded-xl bg-highlight px-4 py-2.5 text-xs font-extrabold text-ink sm:text-sm"
          >
            <RefreshCw className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            <span>
              {isApproving ? 'Sedang mengirim persetujuan kasir…' : 'Sedang memperbarui pesanan…'}
            </span>
          </div>
        )}
        {/* Compact Workspace Utility Strip */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink-secondary">
            <span className="font-bold text-ink">
              {cashierName ? `Kasir: ${cashierName}` : 'Konsol Kasir Tuli'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-bold text-ink tabular-nums">
              {draft.orderNumber}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">v{draft.version}</span>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="/pelanggan"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[32px] items-center gap-1 rounded-md border-2 border-ink bg-surface px-2.5 py-1 text-xs font-extrabold text-ink hover:bg-highlight"
            >
              <span>Tab Pelanggan</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            {onLogoutCashier && (
              <button
                type="button"
                onClick={onLogoutCashier}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-md border-2 border-ink bg-surface px-2.5 py-1 text-xs font-extrabold text-ink hover:bg-status-err-bg cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Keluar</span>
              </button>
            )}
          </div>
        </div>

        {activeTab === 'history' ? (
          <section aria-label="Riwayat tiket pesanan kasir" className="space-y-4">
            <div className="flex items-center gap-2 px-0.5">
              <History className="h-4 w-4 text-ink" strokeWidth={2.4} aria-hidden="true" />
              <h2 className="font-display text-base font-extrabold text-ink">
                Riwayat Tiket Terbit
              </h2>
            </div>
            <OrderHistoryList
              history={history}
              allowClear
              onClearHistory={onClearHistory}
            />
          </section>
        ) : activeTab === 'stock' ? (
          /* Stock Management View for Cashier */
          <section aria-label="Pengelolaan stok menu" className="space-y-4">
            <div className="nb-card rounded-xl bg-surface p-4">
              <h2 className="font-display text-base font-extrabold text-ink">
                Status Ketersediaan Menu
              </h2>
              <p className="mt-0.5 text-xs font-medium text-ink-secondary sm:text-sm">
                Ubah status stok di sini—halaman pelanggan akan otomatis menyesuaikan saat memilih atau memesan menu.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {products.map((product) => (
                <article
                  key={product.id}
                  className="nb-card flex flex-col overflow-hidden rounded-xl bg-surface"
                >
                  <ProductImage
                    product={product}
                    className="aspect-[4/3] w-full shrink-0"
                  />
                  <div className="flex flex-1 flex-col p-3.5">
                    <span className="text-xs font-semibold text-ink-secondary">
                      {CATEGORY_LABELS[product.category]}
                    </span>
                    <h3 className="mt-0.5 font-display text-sm font-extrabold text-ink">
                      {product.name}
                    </h3>
                    <p className="mt-1 font-mono text-sm font-bold text-ink tabular-nums">
                      {formatRupiah(product.basePrice)}
                    </p>

                    <div className="mt-3 pt-3 border-t-2 border-ink">
                      <button
                        type="button"
                        onClick={() => onToggleProductAvailability(product.id)}
                        className={cn(
                          'nb-btn inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-extrabold text-ink cursor-pointer',
                          product.available
                            ? 'bg-status-ok-solid hover:bg-emerald-300'
                            : 'bg-status-err-solid hover:bg-red-300'
                        )}
                      >
                        {product.available ? (
                          <>
                            <PackageCheck className="h-4 w-4" aria-hidden="true" />
                            <span>Tersedia (Tandai Habis)</span>
                          </>
                        ) : (
                          <>
                            <PackageX className="h-4 w-4" aria-hidden="true" />
                            <span>Habis (Aktifkan Lagi)</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : (
          /* Efficient Stacked Deaf Cashier Command Layout (zero wasted side-by-side gaps) */
          <div className="mx-auto w-full max-w-3xl space-y-3.5">
            {liveSession !== undefined && <CashierSessionPicker />}
            {/* 1. Compact Latest Customer Message Strip */}
            <section
              aria-label="Ringkasan maksud pelanggan terbaru"
              className="nb-card rounded-xl bg-highlight px-4 py-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-display font-extrabold uppercase tracking-wide text-ink">
                  Pesan Terakhir Pelanggan
                </span>
                {lastCustomerMsg && (
                  <span className="font-mono font-bold text-ink tabular-nums">
                    {lastCustomerMsg.inputMode === 'voice'
                      ? 'Suara → Teks'
                      : lastCustomerMsg.inputMode === 'menu'
                      ? 'Pilih Menu'
                      : 'Ketik Teks'}{' '}
                    · {formatTimeID(lastCustomerMsg.timestamp)}
                  </span>
                )}
              </div>
              <p className="mt-1 font-display text-base font-extrabold leading-snug text-ink sm:text-lg">
                {lastCustomerMsg
                  ? `“${lastCustomerMsg.content}”`
                  : 'Belum ada ucapan atau pesan dari pelanggan.'}
              </p>
            </section>

            {/* 2. Primary Order Card / Issued Ticket (full clean width) */}
            {ticket ? (
              <section
                key={`cashier-ticket-${ticket.ticketNumber}-${ticket.issuedAt}`}
                aria-label="Tiket pesanan terbit"
                className="nb-card nb-anim-ticket-pop relative overflow-visible rounded-xl bg-surface p-4 sm:p-5"
              >
                <div
                  aria-hidden="true"
                  className="nb-anim-stamp pointer-events-none absolute -right-2 -top-3.5 z-10 rounded-lg border-2 border-ink bg-accent px-3 py-1 font-display text-xs font-extrabold uppercase tracking-wider text-ink shadow-[3px_3px_0_#111111]"
                >
                  ✓ Disetujui
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-ink bg-status-ok-solid px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-ink" strokeWidth={2.6} aria-hidden="true" />
                    <div>
                      <h2 className="font-display text-sm font-extrabold text-ink sm:text-base">
                        Tiket Siap Diproses · <span className="font-mono tabular-nums wrap-anywhere">{ticket.ticketNumber}</span>
                      </h2>
                      <p className="text-xs font-bold text-ink">
                        Disetujui kedua pihak pada v{ticket.version} · {ticket.fulfillment === 'dine_in' ? 'Di Tempat' : 'Bawa Pulang'}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-xl font-bold text-ink tabular-nums">
                    {formatRupiah(ticket.subtotal)}
                  </span>
                </div>

                <ul className="my-3 divide-y-2 divide-dashed divide-ink/20 border-y-2 border-ink">
                  {ticket.items
                    .filter((i) => i.status !== 'unavailable')
                    .map((item, idx) => (
                      <li
                        key={item.itemId}
                        style={{ '--delay': `${180 + idx * 70}ms` } as CSSProperties}
                        className="nb-anim-row flex items-center justify-between gap-3 py-2 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-ink">
                            <span className="font-mono tabular-nums">{item.quantity}×</span>{' '}
                            {item.productName}
                          </p>
                          {item.selectedModifiers.length > 0 && (
                            <p className="text-xs text-ink-secondary">
                              {item.selectedModifiers.map((m) => m.choiceLabel).join(' · ')}
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 font-mono font-bold text-ink tabular-nums">
                          {formatRupiah(item.lineTotal)}
                        </span>
                      </li>
                    ))}
                </ul>

                <button
                  type="button"
                  onClick={onNewSession}
                  className="nb-btn inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-extrabold text-ink cursor-pointer"
                >
                  <ReceiptText className="h-4 w-4" aria-hidden="true" />
                  <span>Layani Pelanggan Berikutnya</span>
                </button>
              </section>
            ) : (
              <section
                aria-label="Kartu pesanan kasir"
                className="nb-card rounded-xl bg-surface p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink pb-3">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h2 className="font-display text-base font-extrabold text-ink">
                      Kartu Pesanan
                    </h2>
                    <span className="font-mono text-xs font-semibold text-ink-secondary tabular-nums wrap-anywhere">
                      {draft.orderNumber} · v{draft.version}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-md border-2 border-ink px-2.5 py-0.5 text-xs font-extrabold text-ink',
                      statusMeta.bg
                    )}
                  >
                    <StatusIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                    <span>{statusMeta.label}</span>
                  </span>
                </div>

                {!hasItems ? (
                  <div className="flex flex-col items-center py-6 text-center sm:flex-row sm:justify-center sm:gap-3 sm:py-5 sm:text-left">
                    <ShoppingBag className="h-8 w-8 shrink-0 text-ink-muted" aria-hidden="true" />
                    <div>
                      <p className="font-display text-sm font-extrabold text-ink">
                        Belum ada draft pesanan
                      </p>
                      <p className="text-xs text-ink-secondary">
                        {liveSession === '' ? 'Pilih kode sesi pelanggan di atas.' : 'Menunggu draft pelanggan.'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 space-y-3">
                    {/* Fulfillment Inline Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-ink-secondary">Layanan</span>
                      <div className="inline-grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={() =>
                            void onApplyCashierRevision(
                              [{ type: 'set_fulfillment', fulfillment: 'dine_in' as FulfillmentType }],
                              'Kasir mengubah layanan ke Makan di Tempat',
                              'Layanan diubah (versi baru dibuat).'
                            )
                          }
                          className={cn(
                            'nb-btn-flat inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-extrabold cursor-pointer whitespace-nowrap',
                            draft.fulfillment === 'dine_in'
                              ? 'bg-ink text-canvas'
                              : needsFulfillment
                              ? 'bg-highlight text-ink'
                              : 'bg-surface text-ink hover:bg-surface-subtle'
                          )}
                        >
                          <UtensilsCrossed className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Di Tempat</span>
                        </button>
                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={() =>
                            void onApplyCashierRevision(
                              [{ type: 'set_fulfillment', fulfillment: 'takeaway' as FulfillmentType }],
                              'Kasir mengubah layanan ke Bawa Pulang',
                              'Layanan diubah (versi baru dibuat).'
                            )
                          }
                          className={cn(
                            'nb-btn-flat inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-extrabold cursor-pointer whitespace-nowrap',
                            draft.fulfillment === 'takeaway'
                              ? 'bg-ink text-canvas'
                              : needsFulfillment
                              ? 'bg-highlight text-ink'
                              : 'bg-surface text-ink hover:bg-surface-subtle'
                          )}
                        >
                          <ShoppingBag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Bawa Pulang</span>
                        </button>
                      </div>
                    </div>

                    {/* Dense Order Item Rows */}
                    <ul className="divide-y-2 divide-dashed divide-ink/20 border-y-2 border-ink">
                      {draft.items.map((item: OrderItem) => (
                        <li
                          key={item.itemId}
                          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <p className="font-display text-sm font-extrabold text-ink">
                                {item.productName}
                              </p>
                              {item.status === 'confirmed' && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-status-ok">
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  <span>Siap</span>
                                </span>
                              )}
                              {item.status === 'needs_confirmation' && (
                                <span className="inline-flex items-center gap-1 rounded bg-highlight px-1.5 py-0.5 text-[11px] font-extrabold text-ink">
                                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                  <span>{item.uncertaintyReason ?? 'Perlu dikonfirmasi'}</span>
                                </span>
                              )}
                              {item.status === 'unavailable' && (
                                <span className="inline-flex items-center gap-1 rounded bg-status-err-solid px-1.5 py-0.5 text-[11px] font-extrabold text-ink">
                                  <XCircle className="h-3 w-3" aria-hidden="true" />
                                  <span>Stok habis</span>
                                </span>
                              )}
                            </div>
                            {(item.selectedModifiers.length > 0 || item.note) && (
                              <p className="mt-0.5 text-xs font-medium text-ink-secondary">
                                {item.selectedModifiers.map((m) => m.choiceLabel).join(' · ')}
                                {item.selectedModifiers.length > 0 && item.note ? ' · ' : ''}
                                {item.note ? `Catatan: ${item.note}` : ''}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            {item.status !== 'unavailable' && (
                              <div className="inline-flex items-center overflow-hidden rounded-lg border-2 border-ink bg-surface">
                                <button
                                  type="button"
                                  disabled={isMutating}
                                  onClick={() =>
                                    void onApplyCashierRevision(
                                      [
                                        {
                                          type: 'update_quantity',
                                          itemId: item.itemId,
                                          quantity: item.quantity - 1,
                                        },
                                      ],
                                      `Kasir mengubah jumlah ${item.productName} menjadi ${Math.max(
                                        0,
                                        item.quantity - 1
                                      )}×`
                                    )
                                  }
                                  aria-label={`Kurangi ${item.productName}`}
                                  className="inline-flex h-8 w-8 items-center justify-center border-r-2 border-ink hover:bg-highlight cursor-pointer"
                                >
                                  <Minus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                                </button>
                                <span className="min-w-[2.2ch] text-center font-mono text-xs font-bold text-ink tabular-nums">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  disabled={isMutating}
                                  onClick={() =>
                                    void onApplyCashierRevision(
                                      [
                                        {
                                          type: 'update_quantity',
                                          itemId: item.itemId,
                                          quantity: item.quantity + 1,
                                        },
                                      ],
                                      `Kasir mengubah jumlah ${item.productName} menjadi ${
                                        item.quantity + 1
                                      }×`
                                    )
                                  }
                                  aria-label={`Tambah ${item.productName}`}
                                  className="inline-flex h-8 w-8 items-center justify-center border-l-2 border-ink hover:bg-highlight cursor-pointer"
                                >
                                  <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                                </button>
                              </div>
                            )}

                            <span className="min-w-[74px] text-right font-mono text-sm font-bold text-ink tabular-nums">
                              {item.status === 'unavailable' ? '—' : formatRupiah(item.lineTotal)}
                            </span>

                            <button
                              type="button"
                              onClick={() =>
                                void onApplyCashierRevision(
                                  [{ type: 'remove_item', itemId: item.itemId }],
                                  `Kasir menghapus ${item.productName}`,
                                  'Item dihapus (versi baru dibuat).'
                                )
                              }
                              aria-label={`Hapus ${item.productName}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded border border-transparent text-ink-muted hover:border-ink hover:bg-status-err-bg hover:text-ink cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>

                    {/* Compact Total + Dual Approval + Primary CTA Row */}
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex flex-wrap items-center gap-3">
                        <div>
                          <p className="text-[11px] font-bold text-ink-secondary">Total Validasi</p>
                          <p className="font-mono text-xl font-bold leading-tight text-ink tabular-nums">
                            {formatRupiah(draft.subtotal)}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 text-xs">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md border-2 border-ink px-2 py-1 font-extrabold text-ink',
                              customerApprovedCurrent ? 'bg-status-ok-solid' : 'bg-surface-subtle'
                            )}
                          >
                            {customerApprovedCurrent ? (
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>Pelanggan {customerApprovedCurrent ? 'OK' : '…'}</span>
                          </span>
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md border-2 border-ink px-2 py-1 font-extrabold text-ink',
                              cashierApprovedCurrent ? 'bg-status-ok-solid' : 'bg-surface-subtle'
                            )}
                          >
                            {cashierApprovedCurrent ? (
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>Kasir {cashierApprovedCurrent ? 'OK' : '…'}</span>
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!canCashierApprove}
                        onClick={() => void onApproveByCashier()}
                        className="nb-btn inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-status-ok-solid px-5 py-2.5 text-sm font-extrabold text-ink hover:bg-emerald-300 disabled:bg-surface-subtle disabled:text-ink-muted cursor-pointer disabled:cursor-not-allowed"
                      >
                        {isApproving ? (
                          <>
                            <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                            <span>Menyetujui…</span>
                          </>
                        ) : !isOnline ? (
                          <>
                            <WifiOff className="h-4 w-4" aria-hidden="true" />
                            <span>Offline</span>
                          </>
                        ) : cashierApprovedCurrent ? (
                          <>
                            <Clock className="h-4 w-4" aria-hidden="true" />
                            <span>Menunggu Pelanggan</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                            <span>Setujui Kasir (v{draft.version})</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* 3. Streamlined Quick Replies & Custom Reply Bar */}
            <section
              aria-label="Respons cepat kasir"
              className="nb-card rounded-xl bg-surface p-3.5"
            >
              <div className="mb-2 flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <span className="shrink-0 font-display text-xs font-extrabold text-ink-secondary">
                  Balas cepat:
                </span>
                {QUICK_REPLY_PRESETS.map((preset) => (
                  <button
                    key={preset.category}
                    type="button"
                    disabled={!canReply}
                    onClick={() => onSendQuickReply(preset.text)}
                    className="nb-btn-flat inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg bg-status-ok-bg px-2.5 py-1 text-xs font-extrabold text-ink whitespace-nowrap hover:bg-status-ok-solid disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <MessageSquareText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{preset.category}</span>
                  </button>
                ))}
              </div>

              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendCustom();
                }}
              >
                <label htmlFor="cashier-custom-reply" className="sr-only">
                  Tulis pesan balasan khusus ke pelanggan
                </label>
                <input
                  id="cashier-custom-reply"
                  disabled={!canReply}
                  type="text"
                  value={customReply}
                  onChange={(e) => setCustomReply(e.target.value)}
                  placeholder={
                    isOnline
                      ? 'Tulis balasan khusus ke layar pelanggan…'
                      : 'Offline — pesan belum bisa dikirim'
                  }
                  className="h-10 min-w-0 flex-1 rounded-lg border-2 border-ink bg-canvas px-3 text-sm font-medium text-ink placeholder:text-ink-muted focus:border-accent"
                />
                <button
                  type="submit"
                  disabled={!canReply || !customReply.trim()}
                  className="nb-btn inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-extrabold text-ink disabled:bg-surface-subtle disabled:text-ink-muted cursor-pointer disabled:cursor-not-allowed"
                >
                  {isOnline ? (
                    <>
                      <Send className="h-4 w-4" aria-hidden="true" />
                      <span>Kirim</span>
                    </>
                  ) : (
                    <>
                      <WifiOff className="h-4 w-4" aria-hidden="true" />
                      <span>Offline</span>
                    </>
                  )}
                </button>
              </form>
            </section>

            {/* 4. Collapsible Live Transcript (keeps Antrean uncluttered) */}
            <section
              aria-label="Transkrip percakapan lengkap"
              aria-live="polite"
              className="rounded-xl border-2 border-ink bg-surface"
            >
              <button
                type="button"
                aria-expanded={isTranscriptOpen}
                onClick={() => setIsTranscriptOpen((open) => !open)}
                className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left cursor-pointer hover:bg-surface-subtle rounded-xl"
              >
                <span className="inline-flex items-center gap-2 font-display text-xs font-extrabold text-ink sm:text-sm">
                  <MessageSquareText className="h-4 w-4 shrink-0" strokeWidth={2.3} aria-hidden="true" />
                  <span>Transkrip Percakapan</span>
                  <span className="font-mono text-xs font-bold text-ink-secondary tabular-nums">
                    ({messages.length})
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-ink-secondary">
                  <span>{isTranscriptOpen ? 'Tutup' : 'Lihat'}</span>
                  {isTranscriptOpen ? (
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  )}
                </span>
              </button>

              {isTranscriptOpen && (
                <div className="max-h-72 space-y-2 overflow-y-auto border-t-2 border-ink bg-canvas p-3">
                  {messages.map((msg) => {
                    const isCustomer = msg.role === 'customer';
                    const isCashier = msg.role === 'cashier';
                    return (
                      <article
                        key={msg.id}
                        className={cn(
                          'rounded-lg border-2 border-ink p-2.5',
                          isCustomer
                            ? 'bg-accent-soft'
                            : isCashier
                            ? 'bg-status-ok-bg sm:ml-6'
                            : 'bg-surface'
                        )}
                      >
                        <div className="mb-0.5 flex items-center gap-1.5 text-[11px]">
                          {isCustomer ? (
                            <User className="h-3.5 w-3.5 shrink-0 text-ink" strokeWidth={2.5} aria-hidden="true" />
                          ) : isCashier ? (
                            <MessageSquareText className="h-3.5 w-3.5 shrink-0 text-ink" strokeWidth={2.5} aria-hidden="true" />
                          ) : (
                            <Bot className="h-3.5 w-3.5 shrink-0 text-ink" strokeWidth={2.5} aria-hidden="true" />
                          )}
                          <span className="font-display font-extrabold text-ink">
                            {isCustomer
                              ? 'Pelanggan'
                              : isCashier
                              ? 'Anda (Kasir)'
                              : 'Asisten SETARA'}
                          </span>
                          {msg.timestamp && (
                            <>
                              <span aria-hidden="true">·</span>
                              <time
                                suppressHydrationWarning
                                className="font-mono text-ink-secondary tabular-nums"
                              >
                                {formatTimeID(msg.timestamp)}
                              </time>
                            </>
                          )}
                        </div>
                        <p className="text-xs font-medium leading-relaxed text-ink sm:text-sm">
                          {msg.content}
                        </p>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'fixed bottom-0 left-1/2 z-40 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 pb-[max(1rem,env(safe-area-inset-bottom))]',
            'transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform md:bottom-6 md:pb-0 md:translate-y-0',
            isBottomNavHidden ? 'translate-y-0' : '-translate-y-[76px]'
          )}
        >
          <div
            className={cn(
              'nb-card-sm flex items-center gap-2.5 rounded-lg px-4 py-2.5 text-xs font-extrabold text-ink sm:text-sm',
              toast.tone === 'ok' ? 'bg-status-ok-solid' : 'bg-highlight'
            )}
          >
            {toast.tone === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
            )}
            <span className="flex-1 wrap-anywhere">{toast.text}</span>
            <button
              type="button"
              onClick={onDismissToast}
              aria-label="Tutup notifikasi"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-ink bg-surface cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
