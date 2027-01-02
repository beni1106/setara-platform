import { isDeepStrictEqual } from 'node:util';

import { CoreApiError, fetchCoreJson } from './core-api.mjs';
import { understandOrder } from './order-understanding.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const editable = new Set(['draft', 'needs_clarification', 'pending_approval']);
const activeSessions = new Set();
const contextMessageCount = 12;

export class AgentRequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function readSession(origin, sessionPath, customerToken, after) {
  const path = after === undefined ? sessionPath : `${sessionPath}?after=${after}`;
  try {
    const { data } = await fetchCoreJson(path, origin, { token: customerToken });
    if (data.viewer_role !== 'customer') {
      throw new AgentRequestError(403, 'SESSION_ACCESS_DENIED');
    }
    return data;
  } catch (error) {
    if (error instanceof CoreApiError && [401, 403, 404].includes(error.status)) {
      throw new AgentRequestError(error.status, 'SESSION_ACCESS_DENIED');
    }
    throw error;
  }
}

function requireOpenSession(state, baseVersion) {
  if (state.session.status !== 'open') {
    throw new AgentRequestError(409, 'SESSION_CLOSED');
  }
  if ((state.order?.version_number ?? null) !== baseVersion) {
    throw new AgentRequestError(409, 'ORDER_VERSION_CHANGED');
  }
}

function sameItems(proposed, current) {
  return isDeepStrictEqual(
    proposed.map(item => ({ ...item, customization: item.customization ?? {} })),
    current.map(({ order_item_id, product_id, quantity, customization }) =>
      ({ order_item_id, product_id, quantity, customization })),
  );
}

async function processTurn({ origin, sessionId, messageId, customerToken, agentToken, baseVersion, provider }) {
  const sessionPath = `/api/v1/sessions/${sessionId}`;
  let state = await readSession(origin, sessionPath, customerToken);
  requireOpenSession(state, baseVersion);

  // Core API returns up to 100 messages, ordered from oldest, unless we pass a cursor.
  const after = Math.max(0, state.session.last_message_seq - contextMessageCount);
  if (after > 0) state = await readSession(origin, sessionPath, customerToken, after);
  requireOpenSession(state, baseVersion);

  const latest = state.messages.at(-1);
  const previous = state.messages.at(-2);
  if (latest?.sender_type === 'ai_agent' && previous?.sender_type === 'customer' &&
      previous.message_id === messageId && latest.seq === state.session.last_message_seq) {
    return { action: 'already_answered', message: latest };
  }
  if (latest?.message_id !== messageId || latest.sender_type !== 'customer' ||
      latest.seq !== state.session.last_message_seq) {
    throw new AgentRequestError(409, 'CUSTOMER_MESSAGE_CHANGED');
  }

  const orderPath = state.order ? `/api/v1/orders/${state.order.order_id}` : '/api/v1/orders';
  const currentOrder = state.order
    ? (await fetchCoreJson(orderPath, origin, { token: customerToken })).data
    : null;
  if (currentOrder && currentOrder.version_number !== baseVersion) {
    throw new AgentRequestError(409, 'ORDER_VERSION_CHANGED');
  }

  let decision;
  try {
    decision = await understandOrder(provider, {
      messages: state.messages.slice(-contextMessageCount),
      currentOrder,
    });
  } catch {
    throw new AgentRequestError(502, 'MODEL_REQUEST_FAILED');
  }

  // Recheck the draft and latest message before writing the model's decision.
  const fresh = await readSession(origin, sessionPath, customerToken, latest.seq - 1);
  requireOpenSession(fresh, baseVersion);
  if (fresh.session.last_message_seq !== latest.seq) {
    throw new AgentRequestError(409, 'CUSTOMER_MESSAGE_CHANGED');
  }

  const write = (path, body) => fetchCoreJson(path, origin, {
    token: agentToken,
    body,
    idempotencyKey: `setara-agent:${messageId}`,
  });

  if (decision.action !== 'draft') {
    const { data } = await write(`${sessionPath}/messages`, {
      type: decision.action === 'clarification' ? 'clarification' : 'text',
      body: decision.message,
      options: decision.options,
    });
    return { action: decision.action, message: data, tools: decision.tools };
  }

  if (currentOrder && !editable.has(fresh.order.status)) {
    throw new AgentRequestError(409, 'ORDER_NOT_EDITABLE');
  }
  if (currentOrder && fresh.order.status !== 'needs_clarification' &&
      sameItems(decision.items, currentOrder.items)) {
    return { action: 'draft_unchanged', order: fresh.order, tools: decision.tools };
  }

  const { data } = currentOrder
    ? await write(`${orderPath}/versions`, { expected_version: baseVersion, items: decision.items })
    : await write(orderPath, { session_id: sessionId, items: decision.items });
  return {
    action: currentOrder ? 'draft_revised' : 'draft_created',
    order: data,
    tools: decision.tools,
  };
}

export async function runSessionAgent(origin, authorization, input) {
  const customerToken = /^Bearer ([^\s,]+)$/i.exec(authorization ?? '')?.[1];
  if (!customerToken) throw new AgentRequestError(401, 'CUSTOMER_TOKEN_REQUIRED');

  const { session_id, message_id, base_version } = input ?? {};
  if (typeof session_id !== 'string' || !uuid.test(session_id) ||
      typeof message_id !== 'string' || !uuid.test(message_id) ||
      (base_version !== null &&
        (!Number.isInteger(base_version) || base_version < 1 || base_version > 2147483647))) {
    throw new AgentRequestError(400, 'INVALID_AGENT_REQUEST');
  }

  const agentToken = process.env.AGENT_API_TOKEN?.trim();
  const provider = process.env.AI_PROVIDER?.trim() || 'ollama';
  if (!agentToken || !['ollama', 'openai'].includes(provider) ||
      (provider === 'openai' && !process.env.OPENAI_API_KEY?.trim())) {
    throw new AgentRequestError(503, 'AGENT_NOT_CONFIGURED');
  }
  if (customerToken === agentToken || ['dev:agent', 'dev:barista'].includes(customerToken)) {
    throw new AgentRequestError(403, 'SESSION_ACCESS_DENIED');
  }

  const sessionId = session_id.toLowerCase();
  if (activeSessions.has(sessionId)) throw new AgentRequestError(409, 'AGENT_BUSY');
  activeSessions.add(sessionId);
  try {
    return await processTurn({
      origin,
      sessionId,
      messageId: message_id.toLowerCase(),
      baseVersion: base_version,
      customerToken,
      agentToken,
      provider,
    });
  } finally {
    activeSessions.delete(sessionId);
  }
}
