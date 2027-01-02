'use client';

import { type CSSProperties, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Minus,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  FulfillmentType,
  OrderDraft,
  OrderItem,
  OrderTicket,
  Product,
} from '../types/setara';
import { cn, formatRupiah, formatTimeID } from '../utils/format';

interface OrderDraftPanelProps {
  draft: OrderDraft;
  ticket: OrderTicket | null;
  products: Product[];
  isMutating?: boolean;
  isApproving?: boolean;
  isOffline?: boolean;
  revisionAlert?: string | null;
  onDismissRevisionAlert?: () => void;
  onUpdateQuantity: (itemId: string, nextQty: number) => void;
  onRemoveItem: (itemId: string) => void;
  onSetFulfillment: (fulfillment: FulfillmentType) => void;
  onSetModifier: (itemId: string, groupId: string, choiceId: string) => void;
  onReplaceItem: (itemId: string, replacementProductId: string) => void;
  onSetNote: (itemId: string, note: string) => void;
  onApproveOrder: () => void;
  onOpenOrder?: () => void;
  onOpenMenu: () => void;
  onStartNewSession: () => void;
}

export function OrderDraftPanel({
  draft,
  ticket,
  products,
  isMutating = false,
  isApproving = false,
  isOffline = false,
  revisionAlert = null,
  onDismissRevisionAlert,
  onUpdateQuantity,
  onRemoveItem,
  onSetFulfillment,
  onSetModifier,
  onReplaceItem,
  onSetNote,
  onApproveOrder,
  onOpenOrder,
  onOpenMenu,
  onStartNewSession,
}: OrderDraftPanelProps) {
  const [editingNoteItemId, setEditingNoteItemId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  if (ticket) {
    return (
      <section
        key={`ticket-${ticket.ticketNumber}-${ticket.issuedAt}`}
        aria-label="Tiket pesanan final"
        className="nb-card nb-anim-ticket-pop relative overflow-visible rounded-xl bg-surface p-5"
      >
        {/* Slammed Neo-Brutalist Rubber Stamp Seal */}
        <div
          aria-hidden="true"
          className="nb-anim-stamp pointer-events-none absolute -right-2 -top-4 z-10 rounded-lg border-2 border-ink bg-accent px-3 py-1 font-display text-xs font-extrabold uppercase tracking-wider text-ink shadow-[3px_3px_0_#111111]"
        >
          ✓ Disetujui
        </div>

        <div className="mb-4 flex items-center gap-3 rounded-lg border-2 border-ink bg-status-ok-solid p-3">
          <div className="nb-anim-check flex h-9 w-9 shrink-0 items-center justify-center rounded-md border-2 border-ink bg-surface">
            <CheckCircle2 className="h-5 w-5 text-ink" strokeWidth={2.7} aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-display text-base font-extrabold text-ink">
              Pesanan Disetujui
            </h2>
            <p className="text-xs font-bold text-ink">
              Pelanggan &amp; kasir cocok di Versi {ticket.version}
            </p>
          </div>
        </div>

        <div className="relative rounded-lg border-2 border-dashed border-ink bg-highlight-soft p-4 text-center">
          <p className="text-xs font-bold text-ink-secondary">
            Nomor Tiket Antrean
          </p>
          <p className="mt-1 font-mono text-lg font-bold tracking-tight text-ink tabular-nums wrap-anywhere sm:text-2xl">
            {ticket.ticketNumber}
          </p>
          <p className="mt-1 text-xs font-semibold text-ink-secondary wrap-anywhere">
            {ticket.orderNumber} ·{' '}
            {ticket.fulfillment === 'dine_in' ? 'Di Tempat' : 'Bawa Pulang'} ·{' '}
            {formatTimeID(ticket.issuedAt)}
          </p>
        </div>

        <ul className="my-4 divide-y-2 divide-dashed divide-ink/25 border-y-2 border-ink">
          {ticket.items
            .filter((item) => item.status !== 'unavailable')
            .map((item, index) => (
              <li
                key={item.itemId}
                style={{ '--delay': `${180 + index * 70}ms` } as CSSProperties}
                className="nb-anim-row flex items-start justify-between gap-3 py-3 text-sm"
              >
                <div>
                  <p className="font-bold text-ink">
                    <span className="font-mono tabular-nums">{item.quantity}×</span>{' '}
                    {item.productName}
                  </p>
                  {item.selectedModifiers.length > 0 && (
                    <p className="mt-0.5 text-xs text-ink-secondary">
                      {item.selectedModifiers.map((m) => m.choiceLabel).join(' · ')}
                    </p>
                  )}
                  {item.note && (
                    <p className="mt-0.5 text-xs font-medium text-ink-secondary">
                      Catatan: {item.note}
                    </p>
                  )}
                </div>
                <span className="font-mono font-bold text-ink tabular-nums shrink-0">
                  {formatRupiah(item.lineTotal)}
                </span>
              </li>
            ))}
        </ul>

        <div className="mb-4 flex items-center justify-between">
          <span className="font-display text-base font-extrabold text-ink">Total</span>
          <span className="font-mono text-xl font-bold text-ink tabular-nums">
            {formatRupiah(ticket.subtotal)}
          </span>
        </div>

        <p className="mb-4 text-xs font-medium leading-relaxed text-ink-secondary">
          Tunjukkan nomor tiket ini saat dipanggil kasir. Pembayaran dilakukan langsung di konter.
        </p>

        <button
          type="button"
          onClick={onStartNewSession}
          className="nb-btn inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-accent px-5 py-3 text-sm font-extrabold text-ink hover:bg-accent-hover cursor-pointer"
        >
          <ReceiptText className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
          <span>Buat Pesanan Baru</span>
        </button>
      </section>
    );
  }

  const hasItems = draft.items.length > 0;
  const hasUnavailable = draft.items.some((i) => i.status === 'unavailable');
  const hasNeedsConfirmation = draft.items.some(
    (i) => i.status === 'needs_confirmation'
  );
  const needsFulfillment = hasItems && draft.fulfillment === 'unset';
  const customerApprovedCurrent = draft.customerApprovedVersion === draft.version;
  const cashierApprovedCurrent = draft.cashierApprovedVersion === draft.version;

  const canApprove =
    hasItems &&
    !hasUnavailable &&
    !hasNeedsConfirmation &&
    !needsFulfillment &&
    !customerApprovedCurrent &&
    !isMutating &&
    !isApproving &&
    !isOffline;

  const statusMeta = !hasItems
    ? { label: 'Kosong', icon: ShoppingBag, bg: 'bg-surface-subtle' }
    : hasUnavailable
    ? { label: 'Stok habis', icon: XCircle, bg: 'bg-status-err-solid' }
    : hasNeedsConfirmation || needsFulfillment
    ? { label: 'Perlu konfirmasi', icon: AlertTriangle, bg: 'bg-highlight' }
    : customerApprovedCurrent && !cashierApprovedCurrent
    ? { label: 'Menunggu kasir', icon: Clock, bg: 'bg-highlight-soft' }
    : { label: 'Siap disetujui', icon: CheckCircle2, bg: 'bg-status-ok-solid' };

  const StatusIcon = statusMeta.icon;

  return (
    <section
      aria-label="Ringkasan pesanan tervalidasi"
      className="nb-card rounded-xl bg-surface p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b-2 border-ink pb-3.5">
        <div>
          <h2 className="font-display text-base font-extrabold text-ink sm:text-lg">
            Ringkasan Pesanan
          </h2>
          <p className="mt-0.5 font-mono text-xs font-semibold text-ink-secondary tabular-nums wrap-anywhere">
            {draft.orderNumber} · v{draft.version}
          </p>
        </div>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md border-2 border-ink px-2.5 py-1 text-xs font-extrabold text-ink shrink-0',
            statusMeta.bg
          )}
        >
          <StatusIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
          <span>{statusMeta.label}</span>
        </span>
      </div>

      {/* Explicit Offline & Loading Feedback */}
      {isOffline && (
        <div
          role="alert"
          className="mt-3.5 flex items-start gap-2 rounded-lg border-2 border-ink bg-status-err-solid p-3 text-xs font-bold text-ink"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
          <span>
            Koneksi terputus — pesanan di bawah tetap tersimpan, tetapi perubahan dan persetujuan belum dapat dikirim.
          </span>
        </div>
      )}

      {(isMutating || isApproving) && (
        <div
          role="status"
          aria-live="polite"
          className="mt-3.5 flex items-center gap-2 rounded-lg border-2 border-ink bg-highlight p-2.5 text-xs font-extrabold text-ink"
        >
          <RefreshCw className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>
            {isApproving ? 'Sedang mengirim konfirmasi pesanan…' : 'Sedang memperbarui pesanan…'}
          </span>
        </div>
      )}

      {/* Revision Alert */}
      {revisionAlert && (
        <div
          role="alert"
          className="mt-3.5 flex items-start gap-2.5 rounded-lg border-2 border-ink bg-highlight p-3 text-xs font-semibold text-ink"
        >
          <RefreshCw className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.4} aria-hidden="true" />
          <div className="flex-1 leading-relaxed">
            <strong className="font-extrabold">Persetujuan lama dibatalkan.</strong>{' '}
            {revisionAlert}
          </div>
          {onDismissRevisionAlert && (
            <button
              type="button"
              onClick={onDismissRevisionAlert}
              className="font-extrabold underline cursor-pointer shrink-0"
            >
              OK
            </button>
          )}
        </div>
      )}

      {/* Empty State */}
      {!hasItems ? (
        <div className="py-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border-2 border-ink bg-surface-subtle">
            <ShoppingBag className="h-6 w-6 text-ink" strokeWidth={2} aria-hidden="true" />
          </div>
          <p className="mt-3 font-display text-base font-extrabold text-ink">
            Pesanan masih kosong
          </p>
          <p className="mx-auto mt-1 max-w-xs text-xs font-medium text-ink-secondary sm:text-sm">
            Gunakan tombol bicara, ketik menu, atau pilih langsung dari katalog.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {onOpenOrder && (
              <button
                type="button"
                onClick={onOpenOrder}
                className="nb-btn inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-extrabold text-ink hover:bg-accent-hover cursor-pointer"
              >
                Pesan Suara / Teks
              </button>
            )}
            <button
              type="button"
              onClick={onOpenMenu}
              className="nb-btn inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-highlight px-4 py-2 text-xs font-extrabold text-ink cursor-pointer"
            >
              Buka Katalog Menu
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {/* Fulfillment Toggle */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-ink">Layanan</span>
              {needsFulfillment && (
                <span className="inline-flex items-center gap-1 font-extrabold text-status-warn">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Wajib pilih</span>
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={draft.fulfillment === 'dine_in'}
                disabled={isMutating}
                onClick={() => onSetFulfillment('dine_in')}
                className={cn(
                  'nb-btn-flat inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold cursor-pointer sm:text-sm',
                  draft.fulfillment === 'dine_in'
                    ? 'bg-ink text-canvas'
                    : needsFulfillment
                    ? 'bg-highlight text-ink'
                    : 'bg-surface text-ink hover:bg-surface-subtle'
                )}
              >
                <UtensilsCrossed className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Di Tempat</span>
              </button>
              <button
                type="button"
                aria-pressed={draft.fulfillment === 'takeaway'}
                disabled={isMutating}
                onClick={() => onSetFulfillment('takeaway')}
                className={cn(
                  'nb-btn-flat inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold cursor-pointer sm:text-sm',
                  draft.fulfillment === 'takeaway'
                    ? 'bg-ink text-canvas'
                    : needsFulfillment
                    ? 'bg-highlight text-ink'
                    : 'bg-surface text-ink hover:bg-surface-subtle'
                )}
              >
                <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Bawa Pulang</span>
              </button>
            </div>
          </div>

          {/* Item List */}
          <ul className="divide-y-2 divide-dashed divide-ink/20 border-y-2 border-ink">
            {draft.items.map((item: OrderItem) => {
              const product = products.find((p) => p.id === item.productId);
              const isEditingNote = editingNoteItemId === item.itemId;

              return (
                <li key={item.itemId} className="space-y-2.5 py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="font-display text-sm font-extrabold text-ink">
                        {item.productName}
                      </h3>

                      {item.selectedModifiers.length > 0 && (
                        <p className="mt-0.5 text-xs font-medium text-ink-secondary">
                          {item.selectedModifiers
                            .map((m) =>
                              m.priceDelta > 0
                                ? `${m.choiceLabel} (+${formatRupiah(m.priceDelta)})`
                                : m.choiceLabel
                            )
                            .join(' · ')}
                        </p>
                      )}

                      <div className="mt-1 flex items-center gap-1 text-xs font-bold">
                        {item.status === 'confirmed' && (
                          <span className="inline-flex items-center gap-1 text-status-ok">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Tervalidasi</span>
                          </span>
                        )}
                        {item.status === 'needs_confirmation' && (
                          <span className="inline-flex items-center gap-1 text-status-warn">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{item.uncertaintyReason ?? 'Perlu dikonfirmasi'}</span>
                          </span>
                        )}
                        {item.status === 'unavailable' && (
                          <span className="inline-flex items-center gap-1 text-status-err">
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{item.uncertaintyReason ?? 'Stok habis'}</span>
                          </span>
                        )}
                      </div>

                      {item.note && !isEditingNote && (
                        <p className="mt-1 text-xs font-medium text-ink-secondary">
                          Catatan: {item.note}
                        </p>
                      )}
                    </div>

                    <div className="text-right shrink-0">
                      <p className="font-mono text-sm font-bold text-ink tabular-nums">
                        {item.status === 'unavailable'
                          ? '—'
                          : formatRupiah(item.lineTotal)}
                      </p>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.itemId)}
                        aria-label={`Hapus ${item.productName}`}
                        className="mt-1 inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent text-ink-muted hover:border-ink hover:bg-status-err-bg hover:text-ink cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Missing Required Modifiers Inline Picker */}
                  {item.status === 'needs_confirmation' &&
                    product &&
                    item.missingGroupIds.length > 0 && (
                      <div className="space-y-2 rounded-lg border-2 border-ink bg-highlight-soft p-2.5">
                        {item.missingGroupIds.map((gid) => {
                          const group = product.optionGroups.find((g) => g.id === gid);
                          if (!group) return null;
                          return (
                            <div key={gid} className="space-y-1.5">
                              <p className="text-xs font-extrabold text-ink">
                                Pilih {group.label}:
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {group.choices.map((ch) => (
                                  <button
                                    key={ch.id}
                                    type="button"
                                    disabled={isMutating || !ch.available}
                                    onClick={() =>
                                      onSetModifier(item.itemId, group.id, ch.id)
                                    }
                                    className="nb-btn-flat inline-flex min-h-[36px] items-center gap-1 rounded-md bg-surface px-2.5 py-1 text-xs font-bold text-ink hover:bg-highlight cursor-pointer"
                                  >
                                    <span>{ch.label}</span>
                                    {ch.priceDelta > 0 && (
                                      <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                                        +{formatRupiah(ch.priceDelta)}
                                      </span>
                                    )}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                  {/* Unavailable Item Alternatives */}
                  {item.status === 'unavailable' &&
                    item.alternativeProductIds &&
                    item.alternativeProductIds.length > 0 && (
                      <div className="space-y-1.5 rounded-lg border-2 border-ink bg-status-err-bg p-2.5">
                        <p className="text-xs font-extrabold text-ink">
                          Ganti ke menu tersedia:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {item.alternativeProductIds.map((altId) => {
                            const alt = products.find((p) => p.id === altId && p.available);
                            if (!alt) return null;
                            return (
                              <button
                                key={alt.id}
                                type="button"
                                disabled={isMutating}
                                onClick={() => onReplaceItem(item.itemId, alt.id)}
                                className="nb-btn-flat inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-surface px-2.5 py-1 text-xs font-bold text-ink hover:bg-highlight cursor-pointer"
                              >
                                <span>{alt.shortName}</span>
                                <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                                  {formatRupiah(alt.basePrice)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  {/* Qty & Note Row */}
                  {item.status !== 'unavailable' && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center overflow-hidden rounded-lg border-2 border-ink bg-surface">
                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={() => onUpdateQuantity(item.itemId, item.quantity - 1)}
                          aria-label={`Kurangi jumlah ${item.productName}`}
                          className="inline-flex h-9 w-9 items-center justify-center border-r-2 border-ink text-ink hover:bg-highlight cursor-pointer"
                        >
                          <Minus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                        </button>
                        <span className="min-w-[2.5ch] text-center font-mono text-sm font-bold text-ink tabular-nums">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={() => onUpdateQuantity(item.itemId, item.quantity + 1)}
                          aria-label={`Tambah jumlah ${item.productName}`}
                          className="inline-flex h-9 w-9 items-center justify-center border-l-2 border-ink text-ink hover:bg-highlight cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                        </button>
                      </div>

                      {!isEditingNote ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteItemId(item.itemId);
                            setNoteDraft(item.note ?? '');
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 text-xs font-bold text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{item.note ? 'Ubah Catatan' : 'Catatan'}</span>
                        </button>
                      ) : (
                        <form
                          className="flex w-full items-center gap-1.5 pt-1"
                          onSubmit={(e) => {
                            e.preventDefault();
                            onSetNote(item.itemId, noteDraft.trim());
                            setEditingNoteItemId(null);
                          }}
                        >
                          <input
                            type="text"
                            value={noteDraft}
                            onChange={(e) => setNoteDraft(e.target.value)}
                            placeholder="Catatan khusus..."
                            aria-label={`Catatan untuk ${item.productName}`}
                            className="min-h-[36px] flex-1 rounded-md border-2 border-ink bg-canvas px-2.5 text-xs font-medium text-ink"
                            autoFocus
                          />
                          <button
                            type="submit"
                            className="min-h-[36px] rounded-md border-2 border-ink bg-ink px-3 text-xs font-bold text-canvas cursor-pointer"
                          >
                            Simpan
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {/* Subtotal */}
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <span className="font-display text-sm font-extrabold text-ink">
                Total Tervalidasi
              </span>
              <p className="text-[11px] font-medium text-ink-secondary">
                Dihitung dari katalog resmi
              </p>
            </div>
            <span className="font-mono text-2xl font-bold text-ink tabular-nums">
              {formatRupiah(draft.subtotal)}
            </span>
          </div>

          {/* Dual Approval Status Box */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div
              className={cn(
                'rounded-lg border-2 border-ink p-2.5',
                customerApprovedCurrent ? 'bg-status-ok-solid' : 'bg-surface-subtle'
              )}
            >
              <p className="font-bold text-ink">Pelanggan</p>
              <p className="mt-0.5 inline-flex items-center gap-1 font-extrabold text-ink">
                {customerApprovedCurrent ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>OK v{draft.version}</span>
                  </>
                ) : (
                  <>
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Menunggu</span>
                  </>
                )}
              </p>
            </div>
            <div
              className={cn(
                'rounded-lg border-2 border-ink p-2.5',
                cashierApprovedCurrent ? 'bg-status-ok-solid' : 'bg-surface-subtle'
              )}
            >
              <p className="font-bold text-ink">Kasir</p>
              <p className="mt-0.5 inline-flex items-center gap-1 font-extrabold text-ink">
                {cashierApprovedCurrent ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>OK v{draft.version}</span>
                  </>
                ) : (
                  <>
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Menunggu</span>
                  </>
                )}
              </p>
            </div>
          </div>

          {/* Primary Approval CTA */}
          <button
            type="button"
            disabled={!canApprove}
            onClick={onApproveOrder}
            className="nb-btn flex min-h-[50px] w-full items-center justify-center gap-2 rounded-lg bg-accent px-5 py-3 text-sm font-extrabold text-ink hover:bg-accent-hover disabled:bg-surface-subtle disabled:text-ink-muted cursor-pointer disabled:cursor-not-allowed"
          >
            {isApproving ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Sedang mengirim konfirmasi…</span>
              </>
            ) : isOffline ? (
              <>
                <WifiOff className="h-4 w-4" aria-hidden="true" />
                <span>Offline — Belum Bisa Disetujui</span>
              </>
            ) : customerApprovedCurrent ? (
              <>
                <Clock className="h-4 w-4" aria-hidden="true" />
                <span>Menunggu Kasir (v{draft.version})</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                <span>Setujui Pesanan (v{draft.version})</span>
              </>
            )}
          </button>

          {!canApprove && !customerApprovedCurrent && (
            <p className="text-center text-xs font-semibold text-ink-secondary">
              {hasUnavailable
                ? 'Ganti atau hapus item stok habis terlebih dahulu.'
                : hasNeedsConfirmation
                ? 'Lengkapi pilihan varian yang masih kurang.'
                : needsFulfillment
                ? 'Pilih Di Tempat atau Bawa Pulang terlebih dahulu.'
                : null}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
