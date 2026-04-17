export type OperationType = 'cancel' | 'refund';

export type PayzenRefundRequestStatus =
  | 'created'
  | 'processing'
  | 'approved'
  | 'rejected'
  | 'failed';

export type PayzenExecutionResultStatus = 'approved' | 'rejected' | 'failed';

export interface PaymentOrderContext {
  payzenOrderId: string; // payments.payzen_payment_orders.id
  internalStatus: string; // payments.payzen_payment_orders.internal_status
  providerStatus: string; // payments.payzen_payment_orders.provider_status
  providerOrderId: string; // payments.payzen_payment_orders.provider_order_id

  originalAmountCents: number; // derived from payments.payment_intents.amount
  currency: string; // derived from payments.payment_intents.currency
}

export interface ExecuteRefundCancelResult {
  refundRequestId: string;
  operationType: OperationType;
  status: PayzenRefundRequestStatus;
  payzenOrderId: string;
  amountCents: number;
  currency: string;
  providerRefundId?: string | null;
  providerStatus?: string | null;
}

export interface RefundRequestDetails {
  id: string;
  tenantId: string;
  paymentIntentId: string;
  payzenOrderId: string;
  operationType: OperationType;
  amountCents: number;
  currency: string;
  reason: string | null;
  status: PayzenRefundRequestStatus;
  requestedBy: string | null;
  providerRefundId: string | null;
  providerStatus: string | null;
  rawResponse: unknown;
  resolvedAt: string | null;
  createdAt: string;
}

