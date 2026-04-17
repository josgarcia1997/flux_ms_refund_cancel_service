import { Injectable } from '@nestjs/common';
import { PoolClient, QueryResultRow } from 'pg';
import { PostgresService } from '../../common/database/postgres.service';

import { OperationType } from '../interfaces/refund-cancel.types';

export interface PaymentContextForRefundCancel {
  payzenOrderId: string;
  internalStatus: string;
  providerStatus: string;
  providerOrderId: string;
  originalAmountCents: number;
  currency: string;
}

@Injectable()
export class RefundCancelRepository {
  constructor(private readonly postgres: PostgresService) {}

  private async query<T extends QueryResultRow>(
    text: string,
    params: unknown[] = [],
    client?: PoolClient,
  ): Promise<T[]> {
    if (client) {
      const result = await client.query<T>(text, params);
      return result.rows;
    }
    return this.postgres.query<T>(text, params);
  }

  async getPaymentContextForUpdate(params: {
    tenantId: string;
    paymentIntentId: string;
    client: PoolClient;
  }): Promise<PaymentContextForRefundCancel | null> {
    const rows = await this.query<{
      payzen_order_id: string;
      internal_status: string;
      provider_status: string;
      provider_order_id: string;
      original_amount_cents: number;
      currency: string;
    }>(
      `
      SELECT
        ppo.id AS payzen_order_id,
        ppo.internal_status,
        ppo.provider_status,
        ppo.provider_order_id,
        ROUND(pi.amount * 100)::bigint AS original_amount_cents,
        pi.currency
      FROM payments.payzen_payment_orders ppo
      INNER JOIN payments.payment_intents pi
        ON pi.id = ppo.payment_intent_id
      WHERE ppo.tenant_id = $1
        AND ppo.payment_intent_id = $2
      ORDER BY ppo.created_at DESC
      LIMIT 1
      FOR UPDATE
      `,
      [params.tenantId, params.paymentIntentId],
      params.client,
    );

    const row = rows[0];
    if (!row) return null;

    return {
      payzenOrderId: row.payzen_order_id,
      internalStatus: row.internal_status,
      providerStatus: row.provider_status,
      providerOrderId: row.provider_order_id,
      originalAmountCents: Number(row.original_amount_cents),
      currency: row.currency,
    };
  }

  async hasActiveRefundRequest(params: {
    tenantId: string;
    paymentIntentId: string;
    client: PoolClient;
  }): Promise<boolean> {
    const rows = await this.query<{ exists: boolean }>(
      `
      SELECT EXISTS (
        SELECT 1
        FROM payments.payzen_refund_requests prr
        WHERE prr.tenant_id = $1
          AND prr.payment_intent_id = $2
          AND prr.status IN ('created','processing')
      ) AS exists
      `,
      [params.tenantId, params.paymentIntentId],
      params.client,
    );

    return Boolean(rows[0]?.exists);
  }

  async sumApprovedRefundCents(params: {
    tenantId: string;
    paymentIntentId: string;
    client: PoolClient;
  }): Promise<number> {
    const rows = await this.query<{ sum_cents: number }>(
      `
      SELECT COALESCE(SUM(amount_cents), 0)::bigint AS sum_cents
      FROM payments.payzen_refund_requests prr
      WHERE prr.tenant_id = $1
        AND prr.payment_intent_id = $2
        AND prr.operation_type = 'refund'
        AND prr.status IN ('approved','processing')
      `,
      [params.tenantId, params.paymentIntentId],
      params.client,
    );

    return Number(rows[0]?.sum_cents ?? 0);
  }

  async insertRefundRequest(params: {
    tenantId: string;
    paymentIntentId: string;
    payzenOrderId: string;
    billRefundRequestId: string | null;
    operationType: OperationType;
    amountCents: number;
    currency: string;
    reason: string | null;
    requestedBy: string | null;
    initialStatus: 'created' | 'processing';
    client: PoolClient;
  }): Promise<{ refundRequestId: string }> {
    const rows = await this.query<{ refund_request_id: string }>(
      `
      INSERT INTO payments.payzen_refund_requests (
        tenant_id,
        payment_intent_id,
        payzen_order_id,
        bill_refund_request_id,
        operation_type,
        amount_cents,
        currency,
        reason,
        status,
        provider_status,
        provider_refund_id,
        raw_response,
        requested_by
      ) VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $10,
        NULL,
        NULL,
        NULL,
        $9
      )
      RETURNING id AS refund_request_id
      `,
      [
        params.tenantId,
        params.paymentIntentId,
        params.payzenOrderId,
        params.billRefundRequestId,
        params.operationType,
        params.amountCents,
        params.currency,
        params.reason,
        params.requestedBy,
        params.initialStatus,
      ],
      params.client,
    );

    return { refundRequestId: rows[0].refund_request_id };
  }

  async updateRefundRequestToFinalStatus(params: {
    refundRequestId: string;
    tenantId: string;
    status: 'approved' | 'rejected' | 'failed';
    providerRefundId: string | null;
    providerStatus: string | null;
    rawResponse: unknown;
    client: PoolClient;
  }): Promise<void> {
    await this.query(
      `
      UPDATE payments.payzen_refund_requests
      SET
        status = $1,
        provider_refund_id = $2,
        provider_status = $3,
        raw_response = $4::jsonb,
        resolved_at = NOW()
      WHERE id = $5
        AND tenant_id = $6
      `,
      [
        params.status,
        params.providerRefundId,
        params.providerStatus,
        JSON.stringify(params.rawResponse ?? null),
        params.refundRequestId,
        params.tenantId,
      ],
      params.client,
    );
  }

  async updateRefundRequestStatus(params: {
    refundRequestId: string;
    tenantId: string;
    status: 'created' | 'processing' | 'approved' | 'rejected' | 'failed';
    client: PoolClient;
  }): Promise<void> {
    await this.query(
      `
      UPDATE payments.payzen_refund_requests
      SET status = $1
      WHERE id = $2
        AND tenant_id = $3
      `,
      [params.status, params.refundRequestId, params.tenantId],
      params.client,
    );
  }

  async updatePaymentOrdersAfterApproved(params: {
    tenantId: string;
    payzenOrderId: string;
    internalStatus: string;
    providerStatus: string | null;
    rawResponse: unknown;
    client: PoolClient;
  }): Promise<void> {
    await this.query(
      `
      UPDATE payments.payzen_payment_orders
      SET
        internal_status = $1,
        provider_status = $2,
        raw_response = $3::jsonb
      WHERE id = $4
        AND tenant_id = $5
      `,
      [
        params.internalStatus,
        params.providerStatus,
        JSON.stringify(params.rawResponse ?? null),
        params.payzenOrderId,
        params.tenantId,
      ],
      params.client,
    );
  }

  async updatePaymentIntentAfterApproved(params: {
    tenantId: string;
    paymentIntentId: string;
    newStatus: string;
    client: PoolClient;
  }): Promise<void> {
    await this.query(
      `
      UPDATE payments.payment_intents
      SET status = $1
      WHERE id = $2
        AND tenant_id = $3
      `,
      [params.newStatus, params.paymentIntentId, params.tenantId],
      params.client,
    );
  }

  async insertBillAuditEvent(params: {
    tenantId: string;
    userId: string | null;
    entityType: string;
    entityId: string;
    eventType: string;
    payload: Record<string, unknown>;
    client: PoolClient;
  }): Promise<void> {
    await this.query(
      `
      INSERT INTO bill.bill_audit_events (
        event_type,
        entity_type,
        entity_id,
        user_id,
        tenant_id,
        channel,
        ip_address,
        payload_json
      ) VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        NULL,
        NULL,
        $6::jsonb
      )
      `,
      [
        params.eventType,
        params.entityType,
        params.entityId,
        params.userId,
        params.tenantId,
        JSON.stringify(params.payload),
      ],
      params.client,
    );
  }

  async getRefundRequestById(params: {
    refundRequestId: string;
    tenantId: string;
  }): Promise<{
    id: string;
    tenant_id: string;
    payment_intent_id: string;
    payzen_order_id: string;
    operation_type: OperationType;
    amount_cents: number;
    currency: string;
    reason: string | null;
    status: 'created' | 'processing' | 'approved' | 'rejected' | 'failed';
    requested_by: string | null;
    provider_refund_id: string | null;
    provider_status: string | null;
    raw_response: unknown;
    resolved_at: string | null;
    created_at: string;
  } | null> {
    const rows = await this.query<{
      id: string;
      tenant_id: string;
      payment_intent_id: string;
      payzen_order_id: string;
      operation_type: OperationType;
      amount_cents: number;
      currency: string;
      reason: string | null;
      status: 'created' | 'processing' | 'approved' | 'rejected' | 'failed';
      requested_by: string | null;
      provider_refund_id: string | null;
      provider_status: string | null;
      raw_response: unknown;
      resolved_at: string | null;
      created_at: string;
    }>(
      `
      SELECT
        id, tenant_id, payment_intent_id, payzen_order_id,
        operation_type, amount_cents, currency, reason, status,
        requested_by, provider_refund_id, provider_status, raw_response,
        resolved_at, created_at
      FROM payments.payzen_refund_requests
      WHERE id = $1
        AND tenant_id = $2
      LIMIT 1
      `,
      [params.refundRequestId, params.tenantId],
    );

    return rows[0] ?? null;
  }

  async userExists(params: {
    tenantId: string;
    userId: string;
    client: PoolClient;
  }): Promise<boolean> {
    const rows = await this.query<{ exists: boolean }>(
      `
      SELECT EXISTS (
        SELECT 1
        FROM iam.users u
        WHERE u.tenant_id = $1
          AND u.id = $2
          AND u.deleted_at IS NULL
      ) AS exists
      `,
      [params.tenantId, params.userId],
      params.client,
    );
    return Boolean(rows[0]?.exists);
  }

  async userHasRole(params: {
    tenantId: string;
    userId: string;
    roleName: string;
    client: PoolClient;
  }): Promise<boolean> {
    const rows = await this.query<{ exists: boolean }>(
      `
      SELECT EXISTS (
        SELECT 1
        FROM iam.user_roles ur
        INNER JOIN iam.roles r ON r.id = ur.role_id
        WHERE ur.tenant_id = $1
          AND ur.user_id = $2
          AND r.tenant_id = $1
          AND r.name = $3
      ) AS exists
      `,
      [params.tenantId, params.userId, params.roleName],
      params.client,
    );
    return Boolean(rows[0]?.exists);
  }

  async getPayzenProviderOrderId(params: {
    tenantId: string;
    payzenOrderId: string;
  }): Promise<string | null> {
    const rows = await this.query<{ provider_order_id: string }>(
      `
      SELECT provider_order_id
      FROM payments.payzen_payment_orders
      WHERE id = $1
        AND tenant_id = $2
      LIMIT 1
      `,
      [params.payzenOrderId, params.tenantId],
    );
    return rows[0]?.provider_order_id ?? null;
  }
}

