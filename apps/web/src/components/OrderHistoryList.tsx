'use client';

import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  History,
  ReceiptText,
  Search,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { OrderTicket } from '../types/setara';
import { cn, formatRupiah, formatTimeID } from '../utils/format';

interface OrderHistoryListProps {
  history: OrderTicket[];
  allowClear?: boolean;
  onClearHistory?: () => void;
  compact?: boolean;
}

function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
  });
}

export function OrderHistoryList({
  history,
  allowClear = false,
  onClearHistory,
  compact = false,
}: OrderHistoryListProps) {
  const [query, setQuery] = useState('');
  const [expandedTicket, setExpandedTicket] = useState<string | null>(
    history[0]?.ticketNumber ?? null
  );
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (t) =>
        t.ticketNumber.toLowerCase().includes(q) ||
        t.orderNumber.toLowerCase().includes(q) ||
        t.items.some((i) => i.productName.toLowerCase().includes(q))
    );
  }, [history, query]);

  const totalRevenue = useMemo(
    () => history.reduce((sum, t) => sum + t.subtotal, 0),
    [history]
  );

  if (history.length === 0) {
    return (
      <div className="nb-card rounded-xl bg-surface p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border-2 border-ink bg-surface-subtle">
          <History className="h-6 w-6 text-ink" strokeWidth={2} aria-hidden="true" />
        </div>
        <h3 className="mt-3 font-display text-base font-extrabold text-ink">
          Belum ada riwayat tiket
        </h3>
        <p className="mx-auto mt-1 max-w-sm text-xs font-medium text-ink-secondary sm:text-sm">
          Tiket yang berhasil disetujui pelanggan dan kasir akan otomatis tersimpan di penyimpanan lokal browser ini.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Summary & Search Controls */}
      <div className={cn('nb-card rounded-xl bg-surface p-4', compact && 'p-3.5')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <p className="text-[11px] font-bold text-ink-secondary">Total Tiket</p>
              <p className="font-mono text-lg font-bold text-ink tabular-nums">
                {history.length}
              </p>
            </div>
            <div className="h-8 w-[2px] bg-ink/15" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-bold text-ink-secondary">Akumulasi Nilai</p>
              <p className="font-mono text-lg font-bold text-ink tabular-nums">
                {formatRupiah(totalRevenue)}
              </p>
            </div>
          </div>

          {allowClear && onClearHistory && (
            <div>
              {confirmClear ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="nb-btn-flat min-h-[36px] rounded-lg bg-surface px-3 text-xs font-bold text-ink cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClearHistory();
                      setConfirmClear(false);
                    }}
                    className="nb-btn min-h-[36px] rounded-lg bg-status-err-solid px-3 text-xs font-extrabold text-ink cursor-pointer"
                  >
                    Ya, Hapus Semua
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="nb-btn-flat inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-surface px-3 text-xs font-bold text-ink hover:bg-status-err-bg cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Hapus Riwayat</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Search Input */}
        <div className="relative mt-3">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nomor tiket atau nama menu..."
            aria-label="Cari riwayat pesanan"
            className="min-h-[40px] w-full rounded-lg border-2 border-ink bg-canvas pl-9 pr-3 text-sm font-medium text-ink placeholder:text-ink-muted focus:border-accent"
          />
        </div>
      </div>

      {/* Filtered Ticket List */}
      {filtered.length === 0 ? (
        <div className="nb-card-sm rounded-xl bg-surface p-6 text-center text-sm font-semibold text-ink-secondary">
          Tidak ada tiket yang cocok dengan pencarian &ldquo;{query}&rdquo;.
        </div>
      ) : (
        <div className={cn('grid grid-cols-1 gap-3', !compact && 'lg:grid-cols-2')}>
          {filtered.map((ticket) => {
            const isExpanded = expandedTicket === ticket.ticketNumber;
            const validItems = ticket.items.filter((i) => i.status !== 'unavailable');
            const totalQty = validItems.reduce((sum, i) => sum + i.quantity, 0);

            return (
              <article
                key={ticket.ticketNumber}
                className="nb-card-sm overflow-hidden rounded-xl bg-surface"
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedTicket(isExpanded ? null : ticket.ticketNumber)
                  }
                  aria-expanded={isExpanded}
                  className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-surface-subtle/60 cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-highlight text-ink">
                      <ReceiptText className="h-5 w-5" strokeWidth={2.3} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-sm font-bold text-ink tabular-nums">
                          {ticket.ticketNumber}
                        </span>
                        <span className="text-xs font-bold text-ink-muted" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-xs font-semibold text-ink-secondary">
                          {formatDateShort(ticket.issuedAt)}, {formatTimeID(ticket.issuedAt)}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs font-medium text-ink-secondary">
                        {totalQty} item ·{' '}
                        {ticket.fulfillment === 'dine_in' ? 'Di Tempat' : 'Bawa Pulang'} ·{' '}
                        v{ticket.version}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-sm font-bold text-ink tabular-nums">
                      {formatRupiah(ticket.subtotal)}
                    </span>
                    {isExpanded ? (
                      <ChevronUp className="h-4 w-4 text-ink" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-ink" aria-hidden="true" />
                    )}
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t-2 border-ink bg-canvas p-4">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-ink-secondary">
                      <span className="font-mono">{ticket.orderNumber}</span>
                      <span className="inline-flex items-center gap-1 font-bold text-ink">
                        {ticket.fulfillment === 'dine_in' ? (
                          <>
                            <UtensilsCrossed className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Di Tempat</span>
                          </>
                        ) : (
                          <>
                            <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Bawa Pulang</span>
                          </>
                        )}
                      </span>
                    </div>

                    <ul className="divide-y divide-dashed divide-ink/25 border-y border-ink/25">
                      {validItems.map((item) => (
                        <li
                          key={item.itemId}
                          className="flex items-start justify-between gap-2 py-2 text-xs sm:text-sm"
                        >
                          <div>
                            <p className="font-bold text-ink">
                              <span className="font-mono tabular-nums">{item.quantity}×</span>{' '}
                              {item.productName}
                            </p>
                            {item.selectedModifiers.length > 0 && (
                              <p className="text-xs text-ink-secondary">
                                {item.selectedModifiers.map((m) => m.choiceLabel).join(' · ')}
                              </p>
                            )}
                            {item.note && (
                              <p className="text-xs text-ink-secondary">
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

                    <div className="mt-2.5 flex items-center justify-between text-sm">
                      <span className="font-display font-extrabold text-ink">Total</span>
                      <span className="font-mono font-bold text-ink tabular-nums">
                        {formatRupiah(ticket.subtotal)}
                      </span>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
