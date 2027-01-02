import {
  ApprovalResult,
  CustomerInputResult,
  DraftRevisionResult,
  OrderDraft,
  OrderItem,
  OrderStatus,
  OrderTicket,
  Product,
  RevisionChange,
  SelectedModifier,
  SetaraServiceAdapter,
  SetaraSessionSnapshot,
} from '../types/setara';
import { createIdempotencyKey } from '../utils/format';
import { buildAuthHeaders, type SetaraAuthRole } from './setaraAuth';
import { createFreshSyncedState } from './setaraSyncStore';

export interface LiveAdapterConfig {
  coreApiBaseUrl: string;
  agentApiBaseUrl: string;
  timeoutMs?: number;
}

interface ApiEnvelope<T> {
  data: T;
}

interface CoreErrorPayload {
  code?: string;
  message?: string;
  error?: string;
}

interface CoreOrderSummary {
  order_id: string;
  order_version_id: string;
  version_number: number;
  order_number?: string;
  status: string;
  total_amount_idr: number;
  fulfillment_type?: 'dine_in' | 'takeaway' | 'unset';
  customer_approved?: boolean;
  barista_approved?: boolean;
  items?: Array<{
    order_item_id?: string;
    product_id: string;
    product_name?: string;
    quantity: number;
    unit_price_idr?: number;
    line_total_idr?: number;
    customization?: Record<string, string>;
    note?: string;
    status?: string;
  }>;
}

interface CoreApprovalPayload {
  order_id: string;
  order_version_id: string;
  decision: 'approved' | 'rejected';
  order_status: string;
}

interface CoreTicketPayload {
  ticket_number: string;
  order_id: string;
  order_version_id: string;
  status: string;
  issued_at: string;
}

export interface CoreSessionPayload {
  session_id: string;
  status: 'open' | 'closed';
  cashier_assigned: boolean;
  last_message_seq: number;
  created_at: string;
  closed_at: string | null;
}

export interface CoreSessionMessagePayload {
  message_id: string;
  seq: number;
  sender_type: 'customer' | 'barista' | 'ai_agent';
  type: 'text' | 'clarification';
  body: string;
  options?: string[];
  created_at: string;
}

export interface CoreSessionPollPayload {
  session: CoreSessionPayload;
  order: CoreOrderSummary | null;
  messages: CoreSessionMessagePayload[];
}

function unwrapEnvelope<T>(payload: ApiEnvelope<T> | T): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in payload &&
    (payload as ApiEnvelope<T>).data !== undefined
  ) {
    return (payload as ApiEnvelope<T>).data;
  }
  return payload as T;
}

function mapCoreOrderStatus(
  status: string,
  customerApproved?: boolean
): OrderStatus {
  if (status === 'confirmed') return 'approved';
  if (status === 'needs_clarification') return 'awaiting_clarification';
  if (status === 'pending_approval') {
    return customerApproved ? 'customer_approved' : 'awaiting_approvals';
  }
  if (status === 'cancelled') return 'error';
  return 'drafting';
}

function buildCustomizationMap(
  modifiers: SelectedModifier[]
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const mod of modifiers) {
    result[mod.groupId] = mod.choiceId;
  }
  return result;
}

function mapOrderItemsForCoreRequest(items: OrderItem[]) {
  return items
    .filter((item) => item.status !== 'unavailable' && item.quantity > 0)
    .map((item) => ({
      ...(item.itemId && !item.itemId.startsWith('item_')
        ? { order_item_id: item.itemId }
        : {}),
      product_id: item.productId,
      quantity: item.quantity,
      ...(item.selectedModifiers.length > 0
        ? { customization: buildCustomizationMap(item.selectedModifiers) }
        : {}),
      ...(item.note ? { note: item.note } : {}),
    }));
}

function normalizeProduct(raw: Record<string, unknown>): Product {
  const id = String(raw.id ?? raw.product_id ?? '');
  const name = String(raw.name ?? 'Menu');
  const rawPrice = raw.basePrice ?? raw.price_idr ?? raw.base_price_idr ?? 0;
  const rawAvailable = raw.available ?? raw.is_available ?? true;
  const rawImage = raw.imageUrl ?? raw.image_url;
  const rawCat = String(raw.category ?? 'coffee');
  const category =
    rawCat === 'non_coffee' || rawCat === 'snack' ? rawCat : 'coffee';

  return {
    id,
    name,
    shortName: String(raw.shortName ?? raw.short_name ?? name),
    category,
    basePrice: Number(rawPrice) || 0,
    description: String(raw.description ?? ''),
    available: Boolean(rawAvailable),
    imageUrl: typeof rawImage === 'string' ? rawImage : undefined,
    fallbackTone:
      raw.fallbackTone === 'bakery' || raw.fallbackTone === 'cocoa'
        ? raw.fallbackTone
        : 'espresso',
    aliases: Array.isArray(raw.aliases) ? raw.aliases.map(String) : [name.toLowerCase()],
    optionGroups: Array.isArray(raw.optionGroups)
      ? (raw.optionGroups as Product['optionGroups'])
      : [],
  };
}

/**
 * Adapter untuk menyambungkan frontend SETARA ke:
 * - Rust Core API (`NEXT_PUBLIC_CORE_API_URL`, default `http://localhost:8081`)
 * - Node.js AI Agent Runtime (`NEXT_PUBLIC_AGENT_API_URL`, default `http://localhost:3001`)
 *
 * Seluruh header `Authorization: Bearer` diambil terpusat dari `setaraAuth.ts`
 * dan setiap request mutasi (`POST`) otomatis menyertakan `Idempotency-Key`.
 */
export function createLiveSetaraAdapter(
  config: LiveAdapterConfig
): SetaraServiceAdapter {
  const coreUrl = config.coreApiBaseUrl.replace(/\/+$/, '');
  const agentUrl = config.agentApiBaseUrl.replace(/\/+$/, '');
  const timeoutMs = config.timeoutMs ?? 12000;
  let cachedProducts: Product[] = [];

  async function requestJson<T>(
    url: string,
    options: RequestInit = {},
    authRole: SetaraAuthRole = 'customer',
    requireIdempotency = false
  ): Promise<T> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error(
        'Tidak ada koneksi internet. Periksa jaringan Anda lalu coba lagi.'
      );
    }

    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

    const method = (options.method ?? 'GET').toUpperCase();
    const extraHeaders: Record<string, string> = {};
    if (requireIdempotency && method !== 'GET') {
      extraHeaders['Idempotency-Key'] = createIdempotencyKey('req', Date.now());
    }

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...buildAuthHeaders(authRole),
          ...extraHeaders,
          ...(options.headers ?? {}),
        },
      });

      if (!response.ok) {
        let serverMessage = '';
        let errorCode = '';
        try {
          const body = (await response.json()) as CoreErrorPayload;
          errorCode = body.code ?? '';
          serverMessage = body.message || body.error || '';
        } catch {
          serverMessage = '';
        }

        if (errorCode === 'VERSION_CONFLICT') {
          throw new Error(
            serverMessage ||
              'Versi pesanan sudah berubah. Silakan muat ulang ringkasan terbaru.'
          );
        }
        if (errorCode === 'SESSION_CLOSED') {
          throw new Error('Sesi percakapan sudah ditutup dan tidak dapat diubah lagi.');
        }

        throw new Error(
          serverMessage || `Server mengembalikan status ${response.status}.`
        );
      }

      const raw = (await response.json()) as ApiEnvelope<T> | T;
      return unwrapEnvelope(raw);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error(
          'Permintaan melebihi batas waktu tunggu server. Silakan coba lagi.'
        );
      }
      if (err instanceof TypeError) {
        throw new Error(
          'Tidak dapat terhubung ke server backend. Pastikan layanan aktif dan CORS sudah diizinkan.'
        );
      }
      throw err;
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  function applyLocalChangesToDraft(
    draft: OrderDraft,
    changes: RevisionChange[]
  ): OrderDraft {
    let nextItems = [...draft.items];
    let nextFulfillment = draft.fulfillment;

    for (const change of changes) {
      if (change.type === 'add_item' && change.productId) {
        const product = cachedProducts.find((p) => p.id === change.productId);
        if (!product) continue;
        const qty = change.quantity ?? 1;
        const mods = change.modifiers ?? [];
        const unitDelta = mods.reduce((acc, m) => acc + m.priceDelta, 0);
        nextItems.push({
          itemId: `item_${Date.now()}`,
          productId: product.id,
          productName: product.name,
          category: product.category,
          quantity: qty,
          unitBasePrice: product.basePrice,
          selectedModifiers: mods,
          missingGroupIds: [],
          lineTotal: (product.basePrice + unitDelta) * qty,
          note: change.note,
          status: product.available ? 'confirmed' : 'unavailable',
        });
      } else if (
        change.type === 'update_quantity' &&
        change.itemId &&
        change.quantity !== undefined
      ) {
        if (change.quantity <= 0) {
          nextItems = nextItems.filter((i) => i.itemId !== change.itemId);
        } else {
          nextItems = nextItems.map((i) =>
            i.itemId === change.itemId
              ? {
                  ...i,
                  quantity: change.quantity!,
                  lineTotal:
                    (i.unitBasePrice +
                      i.selectedModifiers.reduce((a, m) => a + m.priceDelta, 0)) *
                    change.quantity!,
                }
              : i
          );
        }
      } else if (change.type === 'remove_item' && change.itemId) {
        nextItems = nextItems.filter((i) => i.itemId !== change.itemId);
      } else if (change.type === 'set_fulfillment' && change.fulfillment) {
        nextFulfillment = change.fulfillment;
      } else if (change.type === 'set_note' && change.itemId) {
        nextItems = nextItems.map((i) =>
          i.itemId === change.itemId ? { ...i, note: change.note } : i
        );
      }
    }

    return {
      ...draft,
      fulfillment: nextFulfillment,
      items: nextItems,
    };
  }

  function mergeCoreOrderSummary(
    baseDraft: OrderDraft,
    summary: CoreOrderSummary,
    actor: 'customer' | 'cashier' | 'agent',
    revisionNote?: string
  ): OrderDraft {
    const versionChanged = summary.version_number !== baseDraft.version;
    return {
      ...baseDraft,
      orderId: summary.order_id || baseDraft.orderId,
      orderVersionId: summary.order_version_id || baseDraft.orderVersionId,
      orderNumber: summary.order_number || baseDraft.orderNumber,
      version: summary.version_number ?? baseDraft.version,
      fulfillment: summary.fulfillment_type ?? baseDraft.fulfillment,
      subtotal: summary.total_amount_idr ?? baseDraft.subtotal,
      status: mapCoreOrderStatus(summary.status, summary.customer_approved),
      customerApprovedVersion: summary.customer_approved
        ? summary.version_number
        : versionChanged
        ? null
        : baseDraft.customerApprovedVersion,
      cashierApprovedVersion: summary.barista_approved
        ? summary.version_number
        : versionChanged
        ? null
        : baseDraft.cashierApprovedVersion,
      lastRevisionBy: versionChanged ? actor : baseDraft.lastRevisionBy,
      lastRevisionNote: versionChanged
        ? revisionNote ?? baseDraft.lastRevisionNote
        : baseDraft.lastRevisionNote,
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    mode: 'live',

    async getProducts(): Promise<Product[]> {
      const data = await requestJson<Array<Record<string, unknown>>>(
        `${coreUrl}/api/v1/products`,
        {},
        'customer'
      );
      const normalized = Array.isArray(data) ? data.map(normalizeProduct) : [];
      cachedProducts = normalized;
      return normalized;
    },

    async getProductById(productId: string): Promise<Product | null> {
      try {
        const data = await requestJson<Record<string, unknown>>(
          `${coreUrl}/api/v1/products/${encodeURIComponent(productId)}`,
          {},
          'customer'
        );
        return normalizeProduct(data);
      } catch {
        return null;
      }
    },

    createInitialSession(): SetaraSessionSnapshot {
      const fresh = createFreshSyncedState(cachedProducts);
      return {
        sessionId: fresh.sessionId,
        messages: fresh.messages,
        draft: fresh.draft,
        ticket: fresh.ticket,
      };
    },

    async sendCustomerInput({
      sessionId,
      rawText,
      inputMode,
      currentDraft,
    }): Promise<CustomerInputResult> {
      // Sesuai kesepakatan backend & AI Runtime:
      // Frontend mengirim session_id + Authorization: Bearer <customer_token>
      return requestJson<CustomerInputResult>(
        `${agentUrl}/api/v1/sessions/${encodeURIComponent(sessionId)}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            session_id: sessionId,
            text: rawText,
            input_mode: inputMode,
            order_id: currentDraft.orderId,
            expected_version: currentDraft.version,
          }),
        },
        'customer',
        true
      );
    },

    async reviseDraft({
      draft,
      expectedVersion,
      changes,
      actor,
      revisionNote,
    }: {
      draft: OrderDraft;
      expectedVersion: number;
      changes: RevisionChange[];
      actor: 'customer' | 'cashier';
      revisionNote?: string;
    }): Promise<DraftRevisionResult> {
      const role: SetaraAuthRole = actor === 'cashier' ? 'barista' : 'customer';
      const nextLocalDraft = applyLocalChangesToDraft(draft, changes);
      const fullItems = mapOrderItemsForCoreRequest(nextLocalDraft.items);

      const isNewDraftOrder =
        !draft.orderVersionId && draft.orderId.startsWith('ord_');

      const summary = isNewDraftOrder
        ? await requestJson<CoreOrderSummary>(
            `${coreUrl}/api/v1/orders`,
            {
              method: 'POST',
              body: JSON.stringify({
                items: fullItems,
                ...(nextLocalDraft.fulfillment !== 'unset'
                  ? { fulfillment_type: nextLocalDraft.fulfillment }
                  : {}),
              }),
            },
            role,
            true
          )
        : await requestJson<CoreOrderSummary>(
            `${coreUrl}/api/v1/orders/${encodeURIComponent(draft.orderId)}/versions`,
            {
              method: 'POST',
              body: JSON.stringify({
                expected_version: expectedVersion,
                items: fullItems,
                ...(nextLocalDraft.fulfillment !== 'unset'
                  ? { fulfillment_type: nextLocalDraft.fulfillment }
                  : {}),
                ...(revisionNote ? { change_summary: revisionNote } : {}),
              }),
            },
            role,
            true
          );

      const updatedDraft = mergeCoreOrderSummary(
        nextLocalDraft,
        summary,
        actor,
        revisionNote
      );

      const previousApprovalInvalidated =
        updatedDraft.version !== draft.version &&
        (draft.customerApprovedVersion !== null ||
          draft.cashierApprovedVersion !== null);

      return {
        draft: updatedDraft,
        versionIncremented: updatedDraft.version !== draft.version,
        previousApprovalInvalidated,
      };
    },

    async confirmByCustomer({ draft, idempotencyKey }): Promise<ApprovalResult> {
      const approval = await requestJson<CoreApprovalPayload>(
        `${coreUrl}/api/v1/orders/${encodeURIComponent(draft.orderId)}/approvals`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify({
            order_version_id: draft.orderVersionId ?? draft.orderId,
            decision: 'approved',
          }),
        },
        'customer'
      );

      let ticket: OrderTicket | null = null;
      if (approval.order_status === 'confirmed') {
        const ticketRes = await requestJson<CoreTicketPayload>(
          `${coreUrl}/api/v1/orders/${encodeURIComponent(draft.orderId)}/ticket`,
          {},
          'customer'
        );
        ticket = {
          ticketNumber: ticketRes.ticket_number,
          orderId: ticketRes.order_id,
          orderVersionId: ticketRes.order_version_id,
          orderNumber: draft.orderNumber,
          version: draft.version,
          fulfillment: draft.fulfillment,
          items: draft.items,
          subtotal: draft.subtotal,
          issuedAt: ticketRes.issued_at,
        };
      }

      const updatedDraft: OrderDraft = {
        ...draft,
        orderVersionId: approval.order_version_id || draft.orderVersionId,
        customerApprovedVersion: draft.version,
        status:
          approval.order_status === 'confirmed'
            ? 'approved'
            : 'customer_approved',
        updatedAt: new Date().toISOString(),
      };

      return {
        draft: updatedDraft,
        ticket,
        deduplicated: false,
        idempotencyKey,
      };
    },

    async approveByCashierSimulation({ draft }): Promise<ApprovalResult> {
      const idempotencyKey = `idem-${draft.orderId}-v${draft.version}-barista`;
      const approval = await requestJson<CoreApprovalPayload>(
        `${coreUrl}/api/v1/orders/${encodeURIComponent(draft.orderId)}/approvals`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify({
            order_version_id: draft.orderVersionId ?? draft.orderId,
            decision: 'approved',
          }),
        },
        'barista'
      );

      let ticket: OrderTicket | null = null;
      if (approval.order_status === 'confirmed') {
        const ticketRes = await requestJson<CoreTicketPayload>(
          `${coreUrl}/api/v1/orders/${encodeURIComponent(draft.orderId)}/ticket`,
          {},
          'barista'
        );
        ticket = {
          ticketNumber: ticketRes.ticket_number,
          orderId: ticketRes.order_id,
          orderVersionId: ticketRes.order_version_id,
          orderNumber: draft.orderNumber,
          version: draft.version,
          fulfillment: draft.fulfillment,
          items: draft.items,
          subtotal: draft.subtotal,
          issuedAt: ticketRes.issued_at,
        };
      }

      const updatedDraft: OrderDraft = {
        ...draft,
        orderVersionId: approval.order_version_id || draft.orderVersionId,
        cashierApprovedVersion: draft.version,
        status:
          approval.order_status === 'confirmed' ? 'approved' : draft.status,
        updatedAt: new Date().toISOString(),
      };

      return {
        draft: updatedDraft,
        ticket,
        deduplicated: false,
        idempotencyKey,
      };
    },

    setProductAvailability(productId: string, available: boolean): Product[] {
      cachedProducts = cachedProducts.map((p) =>
        p.id === productId ? { ...p, available } : p
      );
      return cachedProducts;
    },

    syncProducts(nextProducts: Product[]): void {
      cachedProducts = nextProducts;
    },
  };
}

/**
 * Helper endpoint Session sesuai docs/api/api-contract.md untuk polling & siklus hidup session.
 */
export function createSessionApiClient(coreApiBaseUrl: string) {
  const coreUrl = coreApiBaseUrl.replace(/\/+$/, '');

  async function callSession<T>(
    path: string,
    role: SetaraAuthRole,
    options: RequestInit = {},
    withIdempotency = false
  ): Promise<T> {
    const res = await fetch(`${coreUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(role),
        ...(withIdempotency
          ? { 'Idempotency-Key': createIdempotencyKey('ses', Date.now()) }
          : {}),
        ...(options.headers ?? {}),
      },
    });
    if (!res.ok) {
      throw new Error(`Permintaan session gagal (${res.status}).`);
    }
    const raw = (await res.json()) as ApiEnvelope<T> | T;
    return unwrapEnvelope(raw);
  }

  return {
    createSession: () =>
      callSession<CoreSessionPayload>(
        '/api/v1/sessions',
        'customer',
        { method: 'POST' },
        true
      ),
    listOpenSessionsForBarista: () =>
      callSession<CoreSessionPayload[]>('/api/v1/sessions', 'barista'),
    pollSession: (sessionId: string, afterSeq = 0, role: SetaraAuthRole = 'customer') =>
      callSession<CoreSessionPollPayload>(
        `/api/v1/sessions/${encodeURIComponent(sessionId)}?after=${afterSeq}`,
        role
      ),
    postMessage: (
      sessionId: string,
      role: SetaraAuthRole,
      payload: { type: 'text' | 'clarification'; body: string; options?: string[] }
    ) =>
      callSession<CoreSessionMessagePayload>(
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages`,
        role,
        { method: 'POST', body: JSON.stringify(payload) },
        true
      ),
    closeSession: (sessionId: string, role: SetaraAuthRole) =>
      callSession<CoreSessionPayload>(
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/close`,
        role,
        { method: 'POST' },
        true
      ),
  };
}
