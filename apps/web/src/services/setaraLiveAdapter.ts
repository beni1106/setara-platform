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
  SessionMessage,
  SetaraServiceAdapter,
  SetaraSessionSnapshot,
} from '../types/setara';
import { createIdempotencyKey } from '../utils/format';
import { buildAuthHeaders, ensureGuestToken, type SetaraAuthRole } from './setaraAuth';
import { appendTicketToHistory, createFreshSyncedState, type SyncedSetaraState } from './setaraSyncStore';

export interface LiveAdapterConfig {
  coreApiBaseUrl: string;
  timeoutMs?: number;
}

interface AgentTurnResult {
  action: 'draft_created' | 'draft_revised' | 'draft_unchanged' | 'clarification' | 'reply' | 'already_answered';
  order?: CoreOrderSummary;
  message?: CoreSessionMessagePayload;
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

function mapOrderItemsForCoreRequest({ items, fulfillment }: OrderDraft) {
  return items
    .filter((item) => item.status !== 'unavailable' && item.quantity > 0)
    .map((item) => ({
      ...(item.itemId && !item.itemId.startsWith('item_')
        ? { order_item_id: item.itemId }
        : {}),
      product_id: item.productId,
      quantity: item.quantity,
      // Core versions accept customization per item, with no order-level service field.
      customization: {
        ...buildCustomizationMap(item.selectedModifiers),
        ...(item.note ? { note: item.note } : {}),
        ...(fulfillment !== 'unset' ? { fulfillment_type: fulfillment } : {}),
      },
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
 * - Node.js AI Agent Runtime melalui route server Next.js
 *
 * Seluruh header `Authorization: Bearer` diambil terpusat dari `setaraAuth.ts`
 * dan setiap request mutasi (`POST`) otomatis menyertakan `Idempotency-Key`.
 */
export function createLiveSetaraAdapter(
  config: LiveAdapterConfig
): SetaraServiceAdapter {
  const coreUrl = config.coreApiBaseUrl.replace(/\/+$/, '');
  const timeoutMs = config.timeoutMs ?? 12000;
  let cachedProducts: Product[] = [];
  let pendingMessage: { sessionId: string; text: string; key: string } | null = null;

  async function requestJson<T>(
    url: string,
    options: RequestInit = {},
    authRole: SetaraAuthRole = 'customer',
    requireIdempotency = false,
    timeout = timeoutMs
  ): Promise<T> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error(
        'Tidak ada koneksi internet. Periksa jaringan Anda lalu coba lagi.'
      );
    }

    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeout);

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

  async function approve(draft: OrderDraft, role: SetaraAuthRole, key: string): Promise<ApprovalResult> {
    if (!draft.orderVersionId) throw new Error('Tunggu hingga draft tersimpan.');
    const approval = await requestJson<CoreApprovalPayload>(
      `${coreUrl}/api/v1/orders/${encodeURIComponent(draft.orderId)}/approvals`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ order_version_id: draft.orderVersionId, decision: 'approved' }),
      },
      role
    );
    const confirmed = approval.order_status === 'confirmed';
    const ticket = confirmed
      ? mapTicket(draft, await createSessionApiClient(coreUrl).getTicket(draft.orderId, role))
      : null;
    const customer = confirmed || role === 'customer' ? draft.version : draft.customerApprovedVersion;
    return {
      draft: {
        ...draft,
        customerApprovedVersion: customer,
        cashierApprovedVersion: confirmed || role === 'barista' ? draft.version : draft.cashierApprovedVersion,
        status: mapCoreOrderStatus(approval.order_status, customer === draft.version),
        updatedAt: new Date().toISOString(),
      },
      ticket,
      deduplicated: false,
      idempotencyKey: key,
    };
  }

  async function ensureSession(sessionId: string) {
    await ensureGuestToken(coreUrl);
    if (!sessionId.startsWith('ses')) return sessionId;
    const session = await requestJson<CoreSessionPayload>(`${coreUrl}/api/v1/sessions`, {
      method: 'POST',
      headers: { 'Idempotency-Key': `web-session-${sessionId}` },
    });
    return session.session_id;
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
      const coreSessionId = await ensureSession(sessionId);
      const sessionUrl = `${coreUrl}/api/v1/sessions/${encodeURIComponent(coreSessionId)}`;
      if (pendingMessage?.sessionId !== coreSessionId || pendingMessage.text !== rawText) {
        // randomUUID is unavailable on HTTP origins other than localhost.
        const key = crypto.getRandomValues(new Uint32Array(4)).join('-');
        pendingMessage = { sessionId: coreSessionId, text: rawText, key };
      }
      const customer = await requestJson<CoreSessionMessagePayload>(`${sessionUrl}/messages`, {
        method: 'POST',
        headers: { 'Idempotency-Key': pendingMessage.key },
        body: JSON.stringify({ type: 'text', body: rawText }),
      });
      const result = await requestJson<AgentTurnResult>(
        '/api/agent/turns',
        {
          method: 'POST',
          body: JSON.stringify({
            session_id: coreSessionId,
            message_id: customer.message_id,
            base_version: currentDraft.orderVersionId ? currentDraft.version : null,
          }),
        },
        'customer',
        false,
        180000
      );
      let draft = currentDraft;
      if (result.order) {
        const order = await requestJson<CoreOrderSummary>(
          `${coreUrl}/api/v1/orders/${encodeURIComponent(result.order.order_id)}`
        );
        draft = hydrateDraft(currentDraft, order, cachedProducts, 'agent');
      }
      const reply = result.message;
      const agentMessage: SessionMessage = {
        id: reply?.message_id ?? `draft-${customer.message_id}`,
        role: 'agent',
        inputMode: 'text',
        content: reply?.body ?? 'Draft pesanan siap ditinjau.',
        timestamp: reply?.created_at ?? draft.updatedAt,
        highlightType: reply?.type === 'clarification' ? 'warning' : 'info',
      };
      pendingMessage = null;
      const versionIncremented = result.action === 'draft_revised';
      return {
        sessionId: coreSessionId,
        customerMessage: {
          id: customer.message_id,
          role: 'customer',
          inputMode,
          content: customer.body,
          timestamp: customer.created_at,
        },
        agentMessage,
        draft,
        clarificationCount: reply?.type === 'clarification' ? 1 : 0,
        versionIncremented,
        previousApprovalInvalidated: versionIncremented &&
          (currentDraft.customerApprovedVersion !== null || currentDraft.cashierApprovedVersion !== null),
      };
    },

    async reviseDraft({
      draft, expectedVersion, changes, actor, revisionNote, sessionId,
    }): Promise<DraftRevisionResult> {
      const role: SetaraAuthRole = actor === 'cashier' ? 'barista' : 'customer';
      const nextLocalDraft = applyLocalChangesToDraft(draft, changes);
      const fullItems = mapOrderItemsForCoreRequest(nextLocalDraft);

      const isNewDraftOrder =
        !draft.orderVersionId;
      const id = isNewDraftOrder && sessionId ? await ensureSession(sessionId) : sessionId;

      const summary = isNewDraftOrder
        ? await requestJson<CoreOrderSummary>(
            `${coreUrl}/api/v1/orders`,
            {
              method: 'POST',
              body: JSON.stringify({
                items: fullItems,
                session_id: id,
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
                ...(revisionNote ? { change_summary: revisionNote } : {}),
              }),
            },
            role,
            true
          );

      const detail = await requestJson<CoreOrderSummary>(
        `${coreUrl}/api/v1/orders/${summary.order_id}`, {}, role
      );
      const updatedDraft = hydrateDraft(nextLocalDraft, detail, cachedProducts, actor, revisionNote);

      const previousApprovalInvalidated =
        updatedDraft.version !== draft.version &&
        (draft.customerApprovedVersion !== null ||
          draft.cashierApprovedVersion !== null);

      return {
        sessionId: id,
        draft: updatedDraft,
        versionIncremented: updatedDraft.version !== draft.version,
        previousApprovalInvalidated,
      };
    },

    async confirmByCustomer({ draft, idempotencyKey }) {
      return approve(draft, 'customer', idempotencyKey);
    },

    async approveByCashierSimulation({ draft }) {
      return approve(draft, 'barista', `idem-${draft.orderId}-v${draft.version}-barista`);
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

export class SessionUnavailableError extends Error {}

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
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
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
      if (res.status === 404 && /^\/api\/v1\/sessions\/[^/]+\?after=/.test(path)) {
        throw new SessionUnavailableError('Sesi pelanggan sudah tidak tersedia.');
      }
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
      callSession<CoreSessionPayload[]>('/api/v1/sessions?queue=true', 'barista'),
    getOrder: (orderId: string, role: SetaraAuthRole) =>
      callSession<CoreOrderSummary>(`/api/v1/orders/${encodeURIComponent(orderId)}`, role),
    getTicket: (orderId: string, role: SetaraAuthRole) =>
      callSession<CoreTicketPayload>(`/api/v1/orders/${encodeURIComponent(orderId)}/ticket`, role),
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

function mergeCoreOrderSummary(
  baseDraft: OrderDraft,
  summary: CoreOrderSummary,
  actor: 'customer' | 'cashier' | 'agent',
  revisionNote?: string
): OrderDraft {
  const versionChanged = summary.order_version_id !== baseDraft.orderVersionId;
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

function hydrateDraft(
  base: OrderDraft, detail: CoreOrderSummary, products: Product[],
  actor: 'agent' | 'cashier' | 'customer', note?: string
): OrderDraft {
  const items = detail.items ?? [];
  const service = items[0]?.customization?.fulfillment_type;
  return {
    ...mergeCoreOrderSummary(base, detail, actor, note),
    fulfillment: service === 'takeaway' || service === 'dine_in' ? service : 'unset',
    items: items.map((item): OrderItem => {
      const product = products.find(p => p.id === item.product_id);
      const selectedModifiers = (product?.optionGroups ?? []).flatMap(group => {
        const choice = group.choices.find(c => c.id === item.customization?.[group.id]);
        return choice ? [{
          groupId: group.id, groupLabel: group.label, choiceId: choice.id,
          choiceLabel: choice.label, priceDelta: choice.priceDelta,
        }] : [];
      });
      return {
        itemId: item.order_item_id ?? item.product_id,
        productId: item.product_id,
        productName: item.product_name ?? 'Menu',
        category: product?.category ?? 'coffee',
        quantity: item.quantity,
        unitBasePrice: item.unit_price_idr ?? 0,
        lineTotal: item.line_total_idr ?? 0,
        selectedModifiers,
        missingGroupIds: [],
        note: item.customization?.note,
        status: 'confirmed',
      };
    }),
  };
}

function mapTicket(draft: OrderDraft, data: CoreTicketPayload): OrderTicket {
  if (data.order_id !== draft.orderId || data.order_version_id !== draft.orderVersionId) {
    throw new Error('Tiket tidak cocok dengan versi pesanan.');
  }
  return {
    ticketNumber: data.ticket_number,
    orderId: data.order_id,
    orderVersionId: data.order_version_id,
    orderNumber: draft.orderNumber,
    version: draft.version,
    fulfillment: draft.fulfillment,
    items: draft.items,
    subtotal: draft.subtotal,
    issuedAt: data.issued_at,
  };
}

export function sessionCode(id: string) {
  return id.startsWith('ses') ? '' : id.slice(0, 8).toUpperCase();
}

// The session summary is authoritative even when there are no new messages.
// Fetch the immutable order detail only when the current version changes.
export async function pollLiveState(
  api: ReturnType<typeof createSessionApiClient>,
  state: SyncedSetaraState,
  role: SetaraAuthRole
): Promise<SyncedSetaraState> {
  const { session, order, messages } = await api.pollSession(state.sessionId, state.lastMessageSeq, role);
  if (session.session_id !== state.sessionId) throw new Error('Sesi tidak cocok.');
  if (session.status === 'closed' && order?.status !== 'confirmed') {
    throw new SessionUnavailableError('Sesi pelanggan telah ditutup.');
  }
  let draft = state.draft;
  let ticket = state.ticket;
  let revisionAlert = state.revisionAlert;
  if (order) {
    const changed = order.order_version_id !== draft.orderVersionId;
    if (changed) {
      const detail = await api.getOrder(order.order_id, role);
      // A concurrent write between GETs must never mix two versions.
      if (detail.order_version_id !== order.order_version_id) return state;
      if (draft.customerApprovedVersion !== null || draft.cashierApprovedVersion !== null) {
        revisionAlert = 'Pesanan berubah ke v' + order.version_number + '. Silakan tinjau dan setujui ulang.';
      }
      draft = hydrateDraft(draft, detail, state.products, role === 'customer' ? 'cashier' : 'customer');
    }
    const customer = order.customer_approved ? draft.version : null;
    const cashier = order.barista_approved ? draft.version : null;
    const status = mapCoreOrderStatus(order.status, order.customer_approved);
    if (draft.customerApprovedVersion !== customer || draft.cashierApprovedVersion !== cashier ||
        draft.status !== status) {
      draft = { ...draft, customerApprovedVersion: customer, cashierApprovedVersion: cashier, status };
    }
    if (order.status === 'confirmed' && !ticket) {
      ticket = mapTicket(draft, await api.getTicket(order.order_id, role));
      revisionAlert = null;
    }
  }
  if (!messages.length && draft === state.draft && ticket === state.ticket) return state;
  const seen = new Set(state.messages.map(m => m.id));
  const incoming = messages.filter(m => !seen.has(m.message_id)).map((m): SessionMessage => ({
    id: m.message_id,
    role: m.sender_type === 'ai_agent' ? 'agent' : m.sender_type === 'barista' ? 'cashier' : 'customer',
    content: m.body,
    inputMode: 'text',
    timestamp: m.created_at,
    highlightType: m.type === 'clarification' ? 'warning' : undefined,
  }));
  return {
    ...state, draft, ticket, revisionAlert,
    messages: [...state.messages, ...incoming],
    lastMessageSeq: messages.at(-1)?.seq ?? state.lastMessageSeq,
    history: ticket ? appendTicketToHistory(state.history, ticket) : state.history,
    updatedAt: new Date().toISOString(),
  };
}
