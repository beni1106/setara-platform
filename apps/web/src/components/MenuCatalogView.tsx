'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { CATEGORY_LABELS } from '../data/seedCatalog';
import { Product, ProductCategory, SelectedModifier } from '../types/setara';
import { cn, formatRupiah } from '../utils/format';
import { ProductImage } from './ProductImage';

interface MenuCatalogViewProps {
  products: Product[];
  onAddProduct: (
    product: Product,
    quantity: number,
    modifiers: SelectedModifier[],
    note?: string
  ) => Promise<void>;
}

const CATEGORIES: Array<'all' | ProductCategory> = [
  'all',
  'coffee',
  'non_coffee',
  'snack',
];

export function MenuCatalogView({ products, onAddProduct }: MenuCatalogViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<'all' | ProductCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeProduct, setActiveProduct] = useState<Product | null>(null);
  const [selectedChoices, setSelectedChoices] = useState<Record<string, string>>({});
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      const matchesCat = selectedCategory === 'all' || p.category === selectedCategory;
      const matchesQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.aliases.some((a) => a.toLowerCase().includes(q));
      return matchesCat && matchesQuery;
    });
  }, [products, selectedCategory, searchQuery]);

  const openProductModal = (product: Product) => {
    const defaults: Record<string, string> = {};
    for (const group of product.optionGroups) {
      const firstAvail = group.choices.find((c) => c.available);
      if (firstAvail) defaults[group.id] = firstAvail.id;
    }
    setSelectedChoices(defaults);
    setQuantity(1);
    setNote('');
    setActiveProduct(product);
  };

  const computeModalUnitPrice = (product: Product): number => {
    let delta = 0;
    for (const group of product.optionGroups) {
      const choiceId = selectedChoices[group.id];
      const choice = group.choices.find((c) => c.id === choiceId);
      if (choice) delta += choice.priceDelta;
    }
    return product.basePrice + delta;
  };

  const handleConfirmAdd = async () => {
    if (!activeProduct || isAdding) return;
    const modifiers: SelectedModifier[] = [];
    for (const group of activeProduct.optionGroups) {
      const choiceId = selectedChoices[group.id];
      const choice = group.choices.find((c) => c.id === choiceId);
      if (choice) {
        modifiers.push({
          groupId: group.id,
          groupLabel: group.label,
          choiceId: choice.id,
          choiceLabel: choice.label,
          priceDelta: choice.priceDelta,
        });
      }
    }

    setIsAdding(true);
    try {
      await onAddProduct(activeProduct, quantity, modifiers, note.trim() || undefined);
      setActiveProduct(null);
    } finally {
      setIsAdding(false);
    }
  };

  return (
    <section aria-label="Katalog menu kopi dan makanan ringan" className="space-y-4">
      {/* Compact Search & Filter Bar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:rounded-xl sm:border-2 sm:border-ink sm:bg-surface sm:p-3 sm:shadow-[3px_3px_0_#111111]">
        <div className="relative w-full sm:order-2 sm:w-56">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-secondary"
            aria-hidden="true"
          />
          <input
            type="text"
            inputMode="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari menu..."
            aria-label="Cari menu"
            className={cn(
              'h-10 w-full rounded-lg border-2 border-ink bg-surface pl-9 text-sm font-medium text-ink shadow-[2px_2px_0_#111111] placeholder:text-ink-muted focus:border-accent sm:h-[38px] sm:bg-canvas sm:shadow-none',
              searchQuery ? 'pr-9' : 'pr-3'
            )}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Hapus pencarian"
              className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Filter kategori menu"
          className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:order-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
        >
          {CATEGORIES.map((cat) => {
            const isActive = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSelectedCategory(cat)}
                className={cn(
                  'nb-btn-flat inline-flex min-h-[36px] shrink-0 items-center rounded-lg px-3 py-1 text-xs font-extrabold whitespace-nowrap cursor-pointer sm:min-h-[38px] sm:px-3.5',
                  isActive
                    ? 'bg-ink text-canvas'
                    : 'bg-surface text-ink hover:bg-highlight sm:bg-surface-subtle'
                )}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            );
          })}
        </div>
      </div>

      {/* Product Grid */}
      {filteredProducts.length === 0 ? (
        <div className="nb-card rounded-xl bg-surface p-10 text-center">
          <p className="font-display text-base font-extrabold text-ink">
            Menu tidak ditemukan
          </p>
          <p className="mt-1 text-sm text-ink-secondary">
            Coba kata kunci lain atau pilih kategori Semua.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSelectedCategory('all');
            }}
            className="nb-btn mt-4 inline-flex min-h-[42px] items-center rounded-lg bg-highlight px-4 py-2 text-xs font-extrabold text-ink cursor-pointer"
          >
            Reset Filter
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredProducts.map((product) => (
            <article
              key={product.id}
              className="nb-card group flex flex-col overflow-hidden rounded-xl bg-surface"
            >
              <ProductImage
                product={product}
                className="aspect-[4/3] w-full shrink-0"
              />
              <div className="flex flex-1 flex-col p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-ink-secondary">
                    {CATEGORY_LABELS[product.category]}
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 font-extrabold',
                      product.available ? 'text-status-ok' : 'text-status-err'
                    )}
                  >
                    {product.available ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Tersedia</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Habis</span>
                      </>
                    )}
                  </span>
                </div>

                <h3 className="mt-1 font-display text-base font-extrabold text-ink">
                  {product.name}
                </h3>
                <p className="mt-0.5 line-clamp-2 flex-1 text-xs font-medium text-ink-secondary">
                  {product.description}
                </p>

                <div className="mt-3 flex items-center justify-between gap-3 border-t-2 border-ink pt-3">
                  <span className="font-mono text-base font-bold text-ink tabular-nums">
                    {formatRupiah(product.basePrice)}
                  </span>
                  <button
                    type="button"
                    onClick={() => openProductModal(product)}
                    disabled={!product.available}
                    className="nb-btn inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-extrabold text-ink hover:bg-accent-hover disabled:bg-surface-subtle disabled:text-ink-muted cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                    <span>{product.available ? 'Pilih' : 'Habis'}</span>
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Modifier Selection Dialog */}
      {activeProduct && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-product-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveProduct(null);
          }}
        >
          <div className="nb-card max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-surface sm:rounded-xl">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b-2 border-ink bg-highlight px-5 py-3.5">
              <div>
                <h3
                  id="modal-product-title"
                  className="font-display text-lg font-extrabold text-ink"
                >
                  {activeProduct.name}
                </h3>
                <p className="font-mono text-xs font-bold text-ink tabular-nums">
                  Mulai {formatRupiah(activeProduct.basePrice)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveProduct(null)}
                aria-label="Tutup pilihan menu"
                className="nb-btn-flat inline-flex h-10 w-10 items-center justify-center rounded-lg bg-surface text-ink hover:bg-surface-subtle cursor-pointer"
              >
                <X className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-5 p-5">
              {activeProduct.optionGroups.map((group) => (
                <fieldset key={group.id} className="space-y-2">
                  <legend className="text-sm font-extrabold text-ink">
                    {group.label}
                    {group.required && (
                      <span className="ml-2 text-xs font-bold text-accent">
                        (Wajib)
                      </span>
                    )}
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {group.choices.map((choice) => {
                      const selected = selectedChoices[group.id] === choice.id;
                      return (
                        <button
                          key={choice.id}
                          type="button"
                          disabled={!choice.available}
                          aria-pressed={selected}
                          onClick={() =>
                            setSelectedChoices((prev) => ({
                              ...prev,
                              [group.id]: choice.id,
                            }))
                          }
                          className={cn(
                            'nb-btn-flat inline-flex min-h-[42px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-bold cursor-pointer disabled:opacity-50',
                            selected
                              ? 'bg-ink text-canvas'
                              : 'bg-surface text-ink hover:bg-highlight'
                          )}
                        >
                          <span>{choice.label}</span>
                          {choice.priceDelta > 0 && (
                            <span
                              className={cn(
                                'font-mono text-xs tabular-nums',
                                selected ? 'text-highlight' : 'text-ink-secondary'
                              )}
                            >
                              +{formatRupiah(choice.priceDelta)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              ))}

              <div className="flex items-center justify-between border-t-2 border-ink pt-4">
                <span className="text-sm font-extrabold text-ink">Jumlah</span>
                <div className="inline-flex items-center overflow-hidden rounded-lg border-2 border-ink bg-surface">
                  <button
                    type="button"
                    aria-label="Kurangi jumlah"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="inline-flex h-11 w-11 items-center justify-center border-r-2 border-ink text-lg font-bold text-ink hover:bg-highlight cursor-pointer"
                  >
                    −
                  </button>
                  <span className="min-w-[3ch] text-center font-mono text-base font-bold text-ink tabular-nums">
                    {quantity}
                  </span>
                  <button
                    type="button"
                    aria-label="Tambah jumlah"
                    onClick={() => setQuantity((q) => Math.min(20, q + 1))}
                    className="inline-flex h-11 w-11 items-center justify-center border-l-2 border-ink text-lg font-bold text-ink hover:bg-highlight cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="product-note-input"
                  className="text-sm font-extrabold text-ink"
                >
                  Catatan khusus (opsional)
                </label>
                <input
                  id="product-note-input"
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Misal: es sedikit, dipotong dua"
                  className="min-h-[44px] w-full rounded-lg border-2 border-ink bg-canvas px-3.5 py-2 text-sm font-medium text-ink placeholder:text-ink-muted focus:border-accent"
                />
              </div>
            </div>

            <div className="sticky bottom-0 border-t-2 border-ink bg-surface p-4">
              <button
                type="button"
                disabled={isAdding}
                onClick={() => void handleConfirmAdd()}
                className="nb-btn flex min-h-[48px] w-full items-center justify-between rounded-lg bg-accent px-5 py-3 text-sm font-extrabold text-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
              >
                <span>{isAdding ? 'Menambahkan...' : 'Tambahkan ke Pesanan'}</span>
                <span className="font-mono tabular-nums">
                  {formatRupiah(computeModalUnitPrice(activeProduct) * quantity)}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
