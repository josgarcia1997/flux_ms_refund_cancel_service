export class RefundPaymentDto {
  requested_amount_cents?: number | null;
  reason?: string | null;
  requested_by?: string | null;
  bill_refund_request_id?: string | null;

  // true = queda en estado created y requiere PATCH /refunds/{id}/approve
  // false = ejecuta de inmediato (flujos automáticos)
  require_approval?: boolean;
}

