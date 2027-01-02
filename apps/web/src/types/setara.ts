export type AppRoute = '/' | '/pelanggan' | '/kasir';

export type ProductCategory = 'coffee' | 'non_coffee' | 'snack';

export type FulfillmentType = 'dine_in' | 'takeaway' | 'unset';

export type InputMode = 'voice' | 'text' | 'quick_reply' | 'menu';

export type MessageRole = 'customer' | 'agent' | 'cashier';

export type ItemConfirmationStatus =
  | 'confirmed'
  | 'needs_confirmation'
  | 'unavailable';

export type OrderStatus =
  | 'drafting'
  | 'awaiting_clarification'
  | 'awaiting_approvals'
  | 'customer_approved'
  | 'approved'
  | 'error';

export interface ProductOptionChoice {
  id: string;
  label: string;
  priceDelta: number;
  available: boolean;
}

export interface ProductOptionGroup {
  id: string;
  label: string;
  required: boolean;
  choices: ProductOptionChoice[];
}

export interface Product {
  id: string;
  name: string;
  shortName: string;
  category: ProductCategory;
  basePrice: number;
  description: string;
  available: boolean;
  imageUrl?: string;
  fallbackTone?: 'espresso' | 'bakery' | 'cocoa';
  aliases: string[];
  optionGroups: ProductOptionGroup[];
}

export interface SelectedModifier {
  groupId: string;
  groupLabel: string;
  choiceId: string;
  choiceLabel: string;
  priceDelta: number;
}

export interface OrderItem {
  itemId: string;
  productId: string;
  productName: string;
  category: ProductCategory;
  quantity: number;
  unitBasePrice: number;
  selectedModifiers: SelectedModifier[];
  missingGroupIds: string[];
  lineTotal: number;
  note?: string;
  status: ItemConfirmationStatus;
  uncertaintyReason?: string;
  alternativeProductIds?: string[];
}

export interface OrderDraft {
  orderId: string;
  orderVersionId?: string;
  orderNumber: string;
  version: number;
  fulfillment: FulfillmentType;
  items: OrderItem[];
  subtotal: number;
  status: OrderStatus;
  customerApprovedVersion: number | null;
  cashierApprovedVersion: number | null;
  lastRevisionBy: 'customer' | 'agent' | 'cashier' | null;
  lastRevisionNote: string | null;
  updatedAt: string;
}

export interface ClarificationOption {
  id: string;
  label: string;
  priceDelta?: number;
  available: boolean;
  meta?: {
    kind: 'modifier' | 'fulfillment' | 'replace_item' | 'remove_item' | 'ack';
    targetItemId?: string;
    groupId?: string;
    choiceId?: string;
    fulfillment?: FulfillmentType;
    replacementProductId?: string;
  };
}

export interface ClarificationPrompt {
  id: string;
  itemId?: string;
  itemName?: string;
  question: string;
  required: boolean;
  resolved: boolean;
  selectedOptionId?: string;
  options: ClarificationOption[];
}

export interface SessionMessage {
  id: string;
  role: MessageRole;
  inputMode: InputMode;
  content: string;
  timestamp: string;
  clarifications?: ClarificationPrompt[];
  highlightType?: 'info' | 'warning' | 'revision' | 'error';
  captionSource?: string;
}

export interface OrderTicket {
  ticketNumber: string;
  orderId: string;
  orderVersionId?: string;
  orderNumber: string;
  version: number;
  fulfillment: FulfillmentType;
  items: OrderItem[];
  subtotal: number;
  issuedAt: string;
}

export interface RevisionChange {
  type:
    | 'add_item'
    | 'update_quantity'
    | 'set_modifier'
    | 'set_note'
    | 'remove_item'
    | 'replace_item'
    | 'set_fulfillment';
  productId?: string;
  itemId?: string;
  quantity?: number;
  groupId?: string;
  choiceId?: string;
  note?: string;
  fulfillment?: FulfillmentType;
  modifiers?: SelectedModifier[];
  replacementProductId?: string;
}

export interface DraftRevisionResult {
  sessionId?: string;
  draft: OrderDraft;
  versionIncremented: boolean;
  previousApprovalInvalidated: boolean;
}

export interface CustomerInputResult {
  sessionId?: string;
  customerMessage: SessionMessage;
  agentMessage: SessionMessage;
  draft: OrderDraft;
  clarificationCount: number;
  versionIncremented: boolean;
  previousApprovalInvalidated: boolean;
}

export interface ApprovalResult {
  draft: OrderDraft;
  ticket: OrderTicket | null;
  deduplicated: boolean;
  idempotencyKey: string;
}

export interface ApiErrorState {
  code: 'STT_ERROR' | 'API_TIMEOUT' | 'VERSION_CONFLICT' | 'VALIDATION_ERROR';
  title: string;
  message: string;
  recoverable: boolean;
}

export interface SetaraSessionSnapshot {
  sessionId: string;
  messages: SessionMessage[];
  draft: OrderDraft;
  ticket: OrderTicket | null;
}

export interface SetaraServiceAdapter {
  mode: 'mock' | 'live';
  getProducts(): Promise<Product[]>;
  getProductById(productId: string): Promise<Product | null>;
  createInitialSession(): SetaraSessionSnapshot;
  sendCustomerInput(params: {
    sessionId: string;
    rawText: string;
    inputMode: 'voice' | 'text';
    currentDraft: OrderDraft;
  }): Promise<CustomerInputResult>;
  reviseDraft(params: {
    sessionId?: string;
    draft: OrderDraft;
    expectedVersion: number;
    changes: RevisionChange[];
    actor: 'customer' | 'cashier';
    revisionNote?: string;
  }): Promise<DraftRevisionResult>;
  confirmByCustomer(params: {
    draft: OrderDraft;
    idempotencyKey: string;
  }): Promise<ApprovalResult>;
  approveByCashierSimulation(params: {
    draft: OrderDraft;
  }): Promise<ApprovalResult>;
  setProductAvailability(productId: string, available: boolean): Product[];
  syncProducts(nextProducts: Product[]): void;
}
