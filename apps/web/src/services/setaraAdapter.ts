import { SEED_PRODUCTS } from '../data/seedCatalog';
import {
  ApprovalResult,
  ClarificationOption,
  ClarificationPrompt,
  CustomerInputResult,
  DraftRevisionResult,
  FulfillmentType,
  OrderDraft,
  OrderItem,
  OrderStatus,
  OrderTicket,
  Product,
  SelectedModifier,
  SessionMessage,
  SetaraServiceAdapter,
  SetaraSessionSnapshot,
} from '../types/setara';
import { createId } from '../utils/format';

/**
 * Kontrak endpoint saat beralih ke live Rust Core API + Node.js AI Runtime:
 * - GET  {NEXT_PUBLIC_CORE_API_URL}/api/v1/products
 * - GET  {NEXT_PUBLIC_CORE_API_URL}/api/v1/products/{id}
 * - POST {NEXT_PUBLIC_AGENT_API_URL}/api/v1/sessions/{sessionId}/messages
 * - POST {NEXT_PUBLIC_CORE_API_URL}/api/v1/orders/{orderId}/revisions (expected_version + idempotency_key)
 * - POST {NEXT_PUBLIC_CORE_API_URL}/api/v1/orders/{orderId}/approvals (role=customer, version)
 */

const NUMBER_WORDS: Record<string, number> = {
  satu: 1,
  sebuah: 1,
  segelas: 1,
  secangkir: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
};

function computeItem(
  product: Product,
  quantity: number,
  selectedModifiers: SelectedModifier[],
  existingItemId?: string,
  note?: string
): OrderItem {
  const missingGroupIds = product.optionGroups
    .filter((group) => group.required)
    .filter((group) => !selectedModifiers.some((m) => m.groupId === group.id))
    .map((group) => group.id);

  const modifierDelta = selectedModifiers.reduce((acc, mod) => acc + mod.priceDelta, 0);
  const unitTotal = product.basePrice + modifierDelta;
  const lineTotal = unitTotal * quantity;

  if (!product.available) {
    return {
      itemId: existingItemId ?? createId('item'),
      productId: product.id,
      productName: product.name,
      category: product.category,
      quantity,
      unitBasePrice: product.basePrice,
      selectedModifiers,
      missingGroupIds: [],
      lineTotal: 0,
      note,
      status: 'unavailable',
      uncertaintyReason: 'Stok habis menurut katalog',
      alternativeProductIds:
        product.category === 'coffee'
          ? ['prod-caffe-latte', 'prod-kopi-susu']
          : product.category === 'non_coffee'
          ? ['prod-matcha-latte', 'prod-caffe-latte']
          : ['prod-banana-bread', 'prod-kentang-goreng'],
    };
  }

  return {
    itemId: existingItemId ?? createId('item'),
    productId: product.id,
    productName: product.name,
    category: product.category,
    quantity,
    unitBasePrice: product.basePrice,
    selectedModifiers,
    missingGroupIds,
    lineTotal,
    note,
    status: missingGroupIds.length > 0 ? 'needs_confirmation' : 'confirmed',
    uncertaintyReason:
      missingGroupIds.length > 0
        ? `Perlu konfirmasi: ${missingGroupIds
            .map((gid) => product.optionGroups.find((g) => g.id === gid)?.label ?? gid)
            .join(', ')}`
        : undefined,
  };
}

function recalculateDraft(
  draft: OrderDraft,
  items: OrderItem[],
  fulfillment: FulfillmentType,
  bumpVersion: boolean,
  actor: 'customer' | 'agent' | 'cashier',
  revisionNote: string | null
): DraftRevisionResult {
  const subtotal = items
    .filter((i) => i.status !== 'unavailable')
    .reduce((sum, item) => sum + item.lineTotal, 0);

  const hasUnavailable = items.some((i) => i.status === 'unavailable');
  const hasNeedsConfirmation = items.some((i) => i.status === 'needs_confirmation');
  const needsFulfillment = items.length > 0 && fulfillment === 'unset';

  const nextVersion = bumpVersion ? draft.version + 1 : draft.version;
  const previousApprovalInvalidated =
    bumpVersion &&
    (draft.customerApprovedVersion !== null || draft.cashierApprovedVersion !== null);

  let nextStatus: OrderStatus = 'drafting';
  if (items.length === 0) {
    nextStatus = 'drafting';
  } else if (hasUnavailable || hasNeedsConfirmation || needsFulfillment) {
    nextStatus = 'awaiting_clarification';
  } else {
    nextStatus = 'awaiting_approvals';
  }

  const nextDraft: OrderDraft = {
    ...draft,
    version: nextVersion,
    fulfillment,
    items,
    subtotal,
    status: nextStatus,
    customerApprovedVersion: bumpVersion ? null : draft.customerApprovedVersion,
    cashierApprovedVersion: bumpVersion ? null : draft.cashierApprovedVersion,
    lastRevisionBy: bumpVersion ? actor : draft.lastRevisionBy,
    lastRevisionNote: bumpVersion ? revisionNote : draft.lastRevisionNote,
    updatedAt: new Date().toISOString(),
  };

  return {
    draft: nextDraft,
    versionIncremented: bumpVersion,
    previousApprovalInvalidated,
  };
}

function extractQuantityNearAlias(text: string, aliasIndex: number): number {
  const beforeSlice = text.slice(Math.max(0, aliasIndex - 18), aliasIndex).trim();
  const afterSlice = text.slice(aliasIndex, aliasIndex + 36).trim();

  const beforeDigit = beforeSlice.match(/(\d+)\s*$/);
  if (beforeDigit) return Math.min(20, Math.max(1, parseInt(beforeDigit[1], 10)));

  const beforeWord = beforeSlice.match(/(satu|dua|tiga|empat|lima|sebuah|segelas|secangkir)\s*$/);
  if (beforeWord) return NUMBER_WORDS[beforeWord[1]] ?? 1;

  const afterDigit = afterSlice.match(/(\d+)\b/);
  if (afterDigit) return Math.min(20, Math.max(1, parseInt(afterDigit[1], 10)));

  const afterWord = afterSlice.match(/\b(satu|dua|tiga|empat|lima)\b/);
  if (afterWord) return NUMBER_WORDS[afterWord[1]] ?? 1;

  return 1;
}

function inferModifiersFromText(lowerText: string, product: Product): SelectedModifier[] {
  const modifiers: SelectedModifier[] = [];

  for (const group of product.optionGroups) {
    if (group.id === 'size') {
      if (/\b(large|besar|jumbo|gede)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'large');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      } else if (/\b(regular|reguler|normal|sedang|kecil|medium)\b/.test(lowerText) && !/pedas sedang/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'regular');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      }
    }

    if (group.id === 'sugar') {
      if (/\b(tanpa gula|no sugar|gak pake gula|ga pake gula|tawar|unsweetened)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'none');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      } else if (/\b(less sugar|sedikit gula|kurang manis|gula sedikit|half sugar)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'less');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      } else if (/\b(gula normal|normal sugar|manis normal)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'normal');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      }
    }

    if (group.id === 'temp') {
      if (/\b(panas|hangat|hot)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'hot');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      } else if (/\b(dingin|es|ice|iced)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'iced');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      }
    }

    if (group.id === 'milk') {
      if (/\b(oat|oat milk|susu oat)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'oat');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      }
    }

    if (group.id === 'spice') {
      if (/\b(pedas ekstra|ekstra pedas|sangat pedas|super pedas|level 3)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'hot');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      } else if (/\b(pedas sedang|agak pedas|sedang pedas|level 2)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'medium');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      } else if (/\b(original|tidak pedas|gak pedas|ga pedas|biasa)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'original');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      }
    }

    if (group.id === 'serving') {
      if (/\b(hangat|dihangatkan|panas|warm)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'warm');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      } else if (/\b(suhu ruang|biasa saja|jangan dihangatkan)\b/.test(lowerText)) {
        const c = group.choices.find((ch) => ch.id === 'room');
        if (c) {
          modifiers.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: c.id,
            choiceLabel: c.label,
            priceDelta: c.priceDelta,
          });
        }
      }
    }
  }

  return modifiers;
}

function buildClarificationsForDraft(
  draft: OrderDraft,
  catalog: Product[]
): ClarificationPrompt[] {
  const prompts: ClarificationPrompt[] = [];

  for (const item of draft.items) {
    const product = catalog.find((p) => p.id === item.productId);
    if (!product) continue;

    if (item.status === 'unavailable') {
      const alternatives = (item.alternativeProductIds ?? [])
        .map((id) => catalog.find((p) => p.id === id))
        .filter((p): p is Product => Boolean(p && p.available));

      const options: ClarificationOption[] = alternatives.map((alt) => ({
        id: `alt-${alt.id}`,
        label: `Ganti ke ${alt.name}`,
        priceDelta: alt.basePrice,
        available: true,
        meta: {
          kind: 'replace_item',
          targetItemId: item.itemId,
          replacementProductId: alt.id,
        },
      }));

      options.push({
        id: `rm-${item.itemId}`,
        label: 'Hapus item ini',
        available: true,
        meta: {
          kind: 'remove_item',
          targetItemId: item.itemId,
        },
      });

      prompts.push({
        id: createId('clr'),
        itemId: item.itemId,
        itemName: item.productName,
        question: `${item.productName} saat ini sedang habis. Pilih menu pengganti atau hapus item dari pesanan:`,
        required: true,
        resolved: false,
        options,
      });
      continue;
    }

    for (const missingGroupId of item.missingGroupIds) {
      const group = product.optionGroups.find((g) => g.id === missingGroupId);
      if (!group) continue;

      prompts.push({
        id: createId('clr'),
        itemId: item.itemId,
        itemName: item.productName,
        question: `Pilih ${group.label.toLowerCase()} untuk ${item.productName}:`,
        required: true,
        resolved: false,
        options: group.choices.map((ch) => ({
          id: `${item.itemId}-${group.id}-${ch.id}`,
          label: ch.label,
          priceDelta: ch.priceDelta,
          available: ch.available,
          meta: {
            kind: 'modifier',
            targetItemId: item.itemId,
            groupId: group.id,
            choiceId: ch.id,
          },
        })),
      });
    }
  }

  if (draft.items.length > 0 && draft.fulfillment === 'unset') {
    prompts.push({
      id: createId('clr'),
      question: 'Pesanan ini untuk dinikmati di tempat atau dibawa pulang?',
      required: true,
      resolved: false,
      options: [
        {
          id: 'fulfill-dine-in',
          label: 'Makan di Tempat (Dine-in)',
          available: true,
          meta: { kind: 'fulfillment', fulfillment: 'dine_in' },
        },
        {
          id: 'fulfill-takeaway',
          label: 'Bawa Pulang (Takeaway)',
          available: true,
          meta: { kind: 'fulfillment', fulfillment: 'takeaway' },
        },
      ],
    });
  }

  return prompts;
}

export function createMockSetaraAdapter(): SetaraServiceAdapter {
  let products: Product[] = SEED_PRODUCTS.map((p) => ({
    ...p,
    optionGroups: p.optionGroups.map((g) => ({
      ...g,
      choices: g.choices.map((c) => ({ ...c })),
    })),
  }));

  const idempotencyCache = new Map<string, ApprovalResult>();
  let ticketCounter = 142;

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  function makeInitialDraft(): OrderDraft {
    return {
      orderId: createId('ord'),
      orderNumber: `STR-${new Date().getHours().toString().padStart(2, '0')}${Math.floor(
        10 + Math.random() * 89
      )}`,
      version: 1,
      fulfillment: 'unset',
      items: [],
      subtotal: 0,
      status: 'drafting',
      customerApprovedVersion: null,
      cashierApprovedVersion: null,
      lastRevisionBy: null,
      lastRevisionNote: null,
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    mode: 'mock',

    async getProducts(): Promise<Product[]> {
      await wait(120);
      return products.map((p) => ({ ...p }));
    },

    async getProductById(productId: string): Promise<Product | null> {
      await wait(80);
      return products.find((p) => p.id === productId) ?? null;
    },

    createInitialSession(): SetaraSessionSnapshot {
      const draft = makeInitialDraft();
      const welcome: SessionMessage = {
        id: createId('msg'),
        role: 'agent',
        inputMode: 'text',
        content:
          'Halo, silakan sebutkan atau ketik pesanan Anda. Semua ucapan akan diubah menjadi teks agar bisa Anda periksa sebelum dikirim ke kasir.',
        timestamp: new Date().toISOString(),
        highlightType: 'info',
      };
      return {
        sessionId: createId('ses'),
        messages: [welcome],
        draft,
        ticket: null,
      };
    },

    async sendCustomerInput({ rawText, inputMode, currentDraft }): Promise<CustomerInputResult> {
      await wait(380);
      const lowerText = rawText.toLowerCase();

      const customerMessage: SessionMessage = {
        id: createId('msg'),
        role: 'customer',
        inputMode,
        content: rawText.trim(),
        timestamp: new Date().toISOString(),
      };

      // Detect fulfillment preference
      let nextFulfillment: FulfillmentType = currentDraft.fulfillment;
      if (/\b(bawa pulang|bungkus|takeaway|take away|take-away)\b/.test(lowerText)) {
        nextFulfillment = 'takeaway';
      } else if (/\b(dine in|dine-in|makan di tempat|minum di sini|di sini)\b/.test(lowerText)) {
        nextFulfillment = 'dine_in';
      }

      // Match products by longest alias first
      const matchedProductIds = new Set<string>();
      const newItems: OrderItem[] = [...currentDraft.items];
      const addedNames: string[] = [];

      const sortedProducts = [...products].sort(
        (a, b) =>
          Math.max(...b.aliases.map((x) => x.length)) -
          Math.max(...a.aliases.map((x) => x.length))
      );

      for (const product of sortedProducts) {
        const sortedAliases = [...product.aliases].sort((a, b) => b.length - a.length);
        for (const alias of sortedAliases) {
          const idx = lowerText.indexOf(alias);
          if (idx !== -1 && !matchedProductIds.has(product.id)) {
            matchedProductIds.add(product.id);
            const qty = extractQuantityNearAlias(lowerText, idx);
            const modifiers = inferModifiersFromText(lowerText, product);

            const existingIdx = newItems.findIndex((item) => item.productId === product.id);
            if (existingIdx !== -1) {
              const existing = newItems[existingIdx];
              const mergedMods = [...existing.selectedModifiers];
              for (const mod of modifiers) {
                const mIdx = mergedMods.findIndex((m) => m.groupId === mod.groupId);
                if (mIdx >= 0) mergedMods[mIdx] = mod;
                else mergedMods.push(mod);
              }
              newItems[existingIdx] = computeItem(
                product,
                existing.quantity + qty,
                mergedMods,
                existing.itemId,
                existing.note
              );
            } else {
              newItems.push(computeItem(product, qty, modifiers));
            }
            addedNames.push(`${qty}× ${product.name}`);
            break;
          }
        }
      }

      // Handle question-only input gracefully
      if (addedNames.length === 0 && nextFulfillment === currentDraft.fulfillment) {
        if (/\b(menu|ada apa|rekomendasi|daftar)\b/.test(lowerText)) {
          return {
            customerMessage,
            agentMessage: {
              id: createId('msg'),
              role: 'agent',
              inputMode: 'text',
              content:
                'Menu kopi yang tersedia saat ini: Es Kopi Susu Gula Aren, Caffe Latte, dan Americano. Untuk non-kopi ada Matcha Latte (Coklat Klasik sedang habis), serta makanan ringan Butter Croissant, Kentang Goreng, dan Banana Bread.',
              timestamp: new Date().toISOString(),
              highlightType: 'info',
            },
            draft: currentDraft,
            clarificationCount: 0,
            versionIncremented: false,
            previousApprovalInvalidated: false,
          };
        }

        if (/\b(stok|habis|kosong|tersedia)\b/.test(lowerText)) {
          const unavailable = products.filter((p) => !p.available).map((p) => p.name);
          return {
            customerMessage,
            agentMessage: {
              id: createId('msg'),
              role: 'agent',
              inputMode: 'text',
              content:
                unavailable.length > 0
                  ? `Menu yang sedang habis saat ini: ${unavailable.join(', ')}. Seluruh menu lainnya tersedia dan siap dipesan.`
                  : 'Semua menu di katalog saat ini tersedia.',
              timestamp: new Date().toISOString(),
              highlightType: 'info',
            },
            draft: currentDraft,
            clarificationCount: 0,
            versionIncremented: false,
            previousApprovalInvalidated: false,
          };
        }

        return {
          customerMessage,
          agentMessage: {
            id: createId('msg'),
            role: 'agent',
            inputMode: 'text',
            content:
              'Maaf, saya belum mengenali nama menu dari pesan tersebut. Coba sebutkan nama menu seperti "Es Kopi Susu", "Caffe Latte", "Kentang Goreng", atau pilih langsung dari tab Menu.',
            timestamp: new Date().toISOString(),
            highlightType: 'warning',
          },
          draft: currentDraft,
          clarificationCount: 0,
          versionIncremented: false,
          previousApprovalInvalidated: false,
        };
      }

      const revisionResult = recalculateDraft(
        currentDraft,
        newItems,
        nextFulfillment,
        true,
        'agent',
        addedNames.length > 0 ? `Menambahkan ${addedNames.join(', ')}` : 'Memperbarui jenis layanan'
      );

      const clarifications = buildClarificationsForDraft(revisionResult.draft, products);
      const hasUnavailable = revisionResult.draft.items.some((i) => i.status === 'unavailable');

      let agentText = '';
      if (addedNames.length > 0 && hasUnavailable) {
        agentText = `Saya mencatat ${addedNames.join(', ')}, namun ada menu yang sedang habis di katalog. Mohon pilih alternatif atau hapus item tersebut.`;
      } else if (addedNames.length > 0 && clarifications.length > 0) {
        agentText = `Saya mencatat ${addedNames.join(', ')} ke draft Versi ${revisionResult.draft.version}. Ada beberapa detail yang perlu dikonfirmasi agar kasir tidak salah menyiapkan pesanan Anda:`;
      } else if (addedNames.length > 0) {
        agentText = `Draft Versi ${revisionResult.draft.version} diperbarui dengan ${addedNames.join(', ')}. Silakan periksa ringkasan di panel pesanan lalu tekan Setujui Pesanan jika sudah sesuai.`;
      } else {
        agentText = `Baik, jenis layanan diubah menjadi ${
          nextFulfillment === 'dine_in' ? 'Makan di Tempat' : 'Bawa Pulang'
        } pada Versi ${revisionResult.draft.version}.`;
      }

      const agentMessage: SessionMessage = {
        id: createId('msg'),
        role: 'agent',
        inputMode: 'text',
        content: agentText,
        timestamp: new Date().toISOString(),
        clarifications: clarifications.length > 0 ? clarifications : undefined,
        highlightType: hasUnavailable ? 'warning' : 'info',
      };

      return {
        customerMessage,
        agentMessage,
        draft: revisionResult.draft,
        clarificationCount: clarifications.length,
        versionIncremented: revisionResult.versionIncremented,
        previousApprovalInvalidated: revisionResult.previousApprovalInvalidated,
      };
    },

    async reviseDraft({
      draft,
      expectedVersion,
      changes,
      actor,
      revisionNote,
    }): Promise<DraftRevisionResult> {
      await wait(160);

      if (draft.version !== expectedVersion) {
        throw new Error(
          `Versi pesanan berubah (diharapkan v${expectedVersion}, aktif v${draft.version}). Silakan tinjau ulang ringkasan terbaru.`
        );
      }

      let nextItems = [...draft.items];
      let nextFulfillment = draft.fulfillment;

      for (const change of changes) {
        if (change.type === 'add_item' && change.productId) {
          const product = products.find((p) => p.id === change.productId);
          if (!product) continue;
          const qty = change.quantity ?? 1;
          const mods = change.modifiers ?? [];
          const existingIdx = nextItems.findIndex(
            (i) => i.productId === product.id && i.note === change.note
          );
          if (existingIdx !== -1 && mods.length === 0) {
            const ex = nextItems[existingIdx];
            nextItems[existingIdx] = computeItem(
              product,
              ex.quantity + qty,
              ex.selectedModifiers,
              ex.itemId,
              ex.note
            );
          } else {
            nextItems.push(computeItem(product, qty, mods, undefined, change.note));
          }
        }

        if (change.type === 'update_quantity' && change.itemId && change.quantity !== undefined) {
          const idx = nextItems.findIndex((i) => i.itemId === change.itemId);
          if (idx === -1) continue;
          if (change.quantity <= 0) {
            nextItems = nextItems.filter((i) => i.itemId !== change.itemId);
          } else {
            const item = nextItems[idx];
            const product = products.find((p) => p.id === item.productId);
            if (!product) continue;
            nextItems[idx] = computeItem(
              product,
              Math.min(20, change.quantity),
              item.selectedModifiers,
              item.itemId,
              item.note
            );
          }
        }

        if (
          change.type === 'set_modifier' &&
          change.itemId &&
          change.groupId &&
          change.choiceId
        ) {
          const idx = nextItems.findIndex((i) => i.itemId === change.itemId);
          if (idx === -1) continue;
          const item = nextItems[idx];
          const product = products.find((p) => p.id === item.productId);
          if (!product) continue;
          const group = product.optionGroups.find((g) => g.id === change.groupId);
          const choice = group?.choices.find((c) => c.id === change.choiceId);
          if (!group || !choice) continue;

          const mods = item.selectedModifiers.filter((m) => m.groupId !== group.id);
          mods.push({
            groupId: group.id,
            groupLabel: group.label,
            choiceId: choice.id,
            choiceLabel: choice.label,
            priceDelta: choice.priceDelta,
          });
          nextItems[idx] = computeItem(product, item.quantity, mods, item.itemId, item.note);
        }

        if (change.type === 'set_note' && change.itemId) {
          const idx = nextItems.findIndex((i) => i.itemId === change.itemId);
          if (idx === -1) continue;
          nextItems[idx] = { ...nextItems[idx], note: change.note };
        }

        if (change.type === 'remove_item' && change.itemId) {
          nextItems = nextItems.filter((i) => i.itemId !== change.itemId);
        }

        if (change.type === 'replace_item' && change.itemId && change.replacementProductId) {
          const idx = nextItems.findIndex((i) => i.itemId === change.itemId);
          const replacement = products.find((p) => p.id === change.replacementProductId);
          if (idx === -1 || !replacement) continue;
          const prev = nextItems[idx];
          nextItems[idx] = computeItem(replacement, prev.quantity, [], prev.itemId, prev.note);
        }

        if (change.type === 'set_fulfillment' && change.fulfillment) {
          nextFulfillment = change.fulfillment;
        }
      }

      return recalculateDraft(
        draft,
        nextItems,
        nextFulfillment,
        true,
        actor,
        revisionNote ?? (actor === 'cashier' ? 'Revisi dari kasir' : 'Perubahan pelanggan')
      );
    },

    async confirmByCustomer({ draft, idempotencyKey }): Promise<ApprovalResult> {
      const cached = idempotencyCache.get(idempotencyKey);
      if (cached) {
        return { ...cached, deduplicated: true };
      }

      await wait(320);

      const updatedDraft: OrderDraft = {
        ...draft,
        customerApprovedVersion: draft.version,
        status:
          draft.cashierApprovedVersion === draft.version ? 'approved' : 'customer_approved',
        updatedAt: new Date().toISOString(),
      };

      let ticket: OrderTicket | null = null;
      if (updatedDraft.cashierApprovedVersion === updatedDraft.version) {
        ticketCounter += 1;
        ticket = {
          ticketNumber: `TKT-${String(ticketCounter).padStart(4, '0')}`,
          orderId: updatedDraft.orderId,
          orderNumber: updatedDraft.orderNumber,
          version: updatedDraft.version,
          fulfillment: updatedDraft.fulfillment,
          items: updatedDraft.items,
          subtotal: updatedDraft.subtotal,
          issuedAt: new Date().toISOString(),
        };
      }

      const result: ApprovalResult = {
        draft: updatedDraft,
        ticket,
        deduplicated: false,
        idempotencyKey,
      };

      idempotencyCache.set(idempotencyKey, result);
      return result;
    },

    async approveByCashierSimulation({ draft }): Promise<ApprovalResult> {
      await wait(240);
      const updatedDraft: OrderDraft = {
        ...draft,
        cashierApprovedVersion: draft.version,
        status:
          draft.customerApprovedVersion === draft.version ? 'approved' : draft.status,
        updatedAt: new Date().toISOString(),
      };

      let ticket: OrderTicket | null = null;
      if (updatedDraft.customerApprovedVersion === updatedDraft.version) {
        ticketCounter += 1;
        ticket = {
          ticketNumber: `TKT-${String(ticketCounter).padStart(4, '0')}`,
          orderId: updatedDraft.orderId,
          orderNumber: updatedDraft.orderNumber,
          version: updatedDraft.version,
          fulfillment: updatedDraft.fulfillment,
          items: updatedDraft.items,
          subtotal: updatedDraft.subtotal,
          issuedAt: new Date().toISOString(),
        };
      }

      return {
        draft: updatedDraft,
        ticket,
        deduplicated: false,
        idempotencyKey: `idem-${draft.orderId}-v${draft.version}-cashier`,
      };
    },

    setProductAvailability(productId: string, available: boolean): Product[] {
      products = products.map((p) => (p.id === productId ? { ...p, available } : p));
      return products.map((p) => ({ ...p }));
    },

    syncProducts(nextProducts: Product[]): void {
      products = nextProducts.map((p) => ({
        ...p,
        optionGroups: p.optionGroups.map((g) => ({
          ...g,
          choices: g.choices.map((c) => ({ ...c })),
        })),
      }));
    },
  };
}
