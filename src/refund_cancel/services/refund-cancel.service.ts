import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PostgresService } from '../../common/database/postgres.service';
import { RefundCancelRepository } from '../repositories/refund-cancel.repository';
import {
  ExecuteRefundCancelResult,
  OperationType,
  RefundRequestDetails,
} from '../interfaces/refund-cancel.types';
import { PayzenTransactionService } from './payzen/payzen-transaction.service';

@Injectable()
export class RefundCancelService {
  constructor(
    private readonly postgres: PostgresService,
    private readonly repository: RefundCancelRepository,
    private readonly payzenTransaction: PayzenTransactionService,
  ) {}

  async cancelPayment(input: {
    tenantId: string;
    paymentIntentId: string;
    reason: string | null;
    requestedBy: string | null;
  }): Promise<ExecuteRefundCancelResult> {
    const creation = await this.createRequest({
      tenantId: input.tenantId,
      paymentIntentId: input.paymentIntentId,
      operationType: 'cancel',
      requestedAmountCents: null,
      reason: input.reason,
      requestedBy: input.requestedBy,
      billRefundRequestId: null,
      initialStatus: 'processing',
    });

    return this.executeRequest({
      tenantId: input.tenantId,
      refundRequestId: creation.refundRequestId,
      operationType: 'cancel',
      payzenOrderId: creation.payzenOrderId,
      providerOrderId: creation.providerOrderId,
      paymentIntentId: input.paymentIntentId,
      amountCents: creation.amountCents,
      currency: creation.currency,
      fullyRefundedAfterThis: true,
      actorUserId: input.requestedBy,
      reason: input.reason,
    });
  }

  async requestRefund(input: {
    tenantId: string;
    paymentIntentId: string;
    requestedAmountCents: number | null;
    reason: string | null;
    requestedBy: string | null;
    billRefundRequestId: string | null;
    requireApproval: boolean;
  }): Promise<ExecuteRefundCancelResult> {
    const initialStatus = input.requireApproval ? 'created' : 'processing';
    const creation = await this.createRequest({
      tenantId: input.tenantId,
      paymentIntentId: input.paymentIntentId,
      operationType: 'refund',
      requestedAmountCents: input.requestedAmountCents,
      reason: input.reason,
      requestedBy: input.requestedBy,
      billRefundRequestId: input.billRefundRequestId,
      initialStatus,
    });

    if (input.requireApproval) {
      return {
        refundRequestId: creation.refundRequestId,
        operationType: 'refund',
        status: 'created',
        payzenOrderId: creation.payzenOrderId,
        amountCents: creation.amountCents,
        currency: creation.currency,
        providerRefundId: null,
        providerStatus: null,
      };
    }

    return this.executeRequest({
      tenantId: input.tenantId,
      refundRequestId: creation.refundRequestId,
      operationType: 'refund',
      payzenOrderId: creation.payzenOrderId,
      providerOrderId: creation.providerOrderId,
      paymentIntentId: input.paymentIntentId,
      amountCents: creation.amountCents,
      currency: creation.currency,
      fullyRefundedAfterThis: creation.fullyRefundedAfterThis,
      actorUserId: input.requestedBy,
      reason: input.reason,
    });
  }

  async approveRefund(input: {
    tenantId: string;
    refundRequestId: string;
    approvedBy: string;
    reason: string | null;
  }): Promise<ExecuteRefundCancelResult> {
    const refund = await this.repository.getRefundRequestById({
      tenantId: input.tenantId,
      refundRequestId: input.refundRequestId,
    });
    if (!refund) {
      throw new NotFoundException('Refund no encontrado');
    }
    if (refund.operation_type !== 'refund') {
      throw new BadRequestException(
        'PATCH /refunds/{id}/approve solo aplica a refunds',
      );
    }
    if (refund.status !== 'created') {
      throw new BadRequestException(
        'Solo se pueden aprobar refunds en estado created',
      );
    }
    if (!refund.requested_by) {
      throw new BadRequestException(
        'Refund inválido: requested_by ausente para flujo four-eyes',
      );
    }
    if (refund.requested_by === input.approvedBy) {
      throw new BadRequestException(
        'Four-eyes inválido: approved_by debe ser distinto a requested_by',
      );
    }

    const providerOrderId = await this.repository.getPayzenProviderOrderId({
      tenantId: input.tenantId,
      payzenOrderId: refund.payzen_order_id,
    });
    if (!providerOrderId) {
      throw new NotFoundException(
        'No existe provider_order_id para la orden PayZen del refund',
      );
    }

    await this.postgres.withTransaction(async (client) => {
      const requesterExists = await this.repository.userExists({
        tenantId: input.tenantId,
        userId: refund.requested_by!,
        client,
      });
      const approverExists = await this.repository.userExists({
        tenantId: input.tenantId,
        userId: input.approvedBy,
        client,
      });
      if (!requesterExists || !approverExists) {
        throw new BadRequestException(
          'requested_by y approved_by deben existir en iam.users',
        );
      }

      const requesterHasRole = await this.repository.userHasRole({
        tenantId: input.tenantId,
        userId: refund.requested_by!,
        roleName: 'refund_approver',
        client,
      });
      const approverHasRole = await this.repository.userHasRole({
        tenantId: input.tenantId,
        userId: input.approvedBy,
        roleName: 'refund_approver',
        client,
      });
      if (!requesterHasRole || !approverHasRole) {
        throw new BadRequestException(
          'requested_by y approved_by deben tener rol refund_approver',
        );
      }

      await this.repository.updateRefundRequestStatus({
        refundRequestId: refund.id,
        tenantId: input.tenantId,
        status: 'processing',
        client,
      });

      await this.repository.insertBillAuditEvent({
        tenantId: input.tenantId,
        userId: input.approvedBy,
        entityType: 'payment_intent',
        entityId: refund.payment_intent_id,
        eventType: 'refund_cancel.refund_approved',
        payload: {
          refund_request_id: refund.id,
          requested_by: refund.requested_by,
          approved_by: input.approvedBy,
          reason: input.reason,
        },
        client,
      });
    });

    return this.executeRequest({
      tenantId: input.tenantId,
      refundRequestId: refund.id,
      operationType: 'refund',
      payzenOrderId: refund.payzen_order_id,
      providerOrderId,
      paymentIntentId: refund.payment_intent_id,
      amountCents: Number(refund.amount_cents),
      currency: refund.currency,
      fullyRefundedAfterThis: false, // recalculado por estado final en executeRequest
      actorUserId: input.approvedBy,
      reason: input.reason ?? refund.reason ?? null,
    });
  }

  async getRefund(input: {
    tenantId: string;
    refundRequestId: string;
  }): Promise<RefundRequestDetails> {
    const refund = await this.repository.getRefundRequestById({
      tenantId: input.tenantId,
      refundRequestId: input.refundRequestId,
    });
    if (!refund) {
      throw new NotFoundException('Refund no encontrado');
    }
    return {
      id: refund.id,
      tenantId: refund.tenant_id,
      paymentIntentId: refund.payment_intent_id,
      payzenOrderId: refund.payzen_order_id,
      operationType: refund.operation_type,
      amountCents: Number(refund.amount_cents),
      currency: refund.currency,
      reason: refund.reason,
      status: refund.status,
      requestedBy: refund.requested_by,
      providerRefundId: refund.provider_refund_id,
      providerStatus: refund.provider_status,
      rawResponse: refund.raw_response,
      resolvedAt: refund.resolved_at,
      createdAt: refund.created_at,
    };
  }

  private deriveOperationTypeFromPayzenInternalStatus(
    internalStatus: string,
  ): OperationType {
    if (internalStatus === 'pending_payment') return 'cancel';
    if (internalStatus === 'paid') return 'refund';

    throw new BadRequestException(
      `No se puede ejecutar cancel/refund para internal_status=${internalStatus}`,
    );
  }

  private async createRequest(input: {
    tenantId: string;
    paymentIntentId: string;
    operationType: OperationType;
    requestedAmountCents: number | null;
    reason: string | null;
    requestedBy: string | null;
    billRefundRequestId: string | null;
    initialStatus: 'created' | 'processing';
  }) {
    return this.postgres.withTransaction(async (client) => {
      const context = await this.repository.getPaymentContextForUpdate({
        tenantId: input.tenantId,
        paymentIntentId: input.paymentIntentId,
        client,
      });
      if (!context) {
        throw new NotFoundException(
          'No existe payzen_payment_orders para el payment_intent_id solicitado',
        );
      }

      const derivedOperationType = this.deriveOperationTypeFromPayzenInternalStatus(
        context.internalStatus,
      );
      if (derivedOperationType !== input.operationType) {
        throw new BadRequestException(
          `La operación ${input.operationType} no aplica para internal_status=${context.internalStatus}`,
        );
      }

      const hasActive = await this.repository.hasActiveRefundRequest({
        tenantId: input.tenantId,
        paymentIntentId: input.paymentIntentId,
        client,
      });
      if (hasActive) {
        throw new BadRequestException(
          'Ya existe una operación activa para este payment_intent',
        );
      }

      const alreadyRefundedCents =
        input.operationType === 'refund'
          ? await this.repository.sumApprovedRefundCents({
              tenantId: input.tenantId,
              paymentIntentId: input.paymentIntentId,
              client,
            })
          : 0;
      const remainingCents = context.originalAmountCents - alreadyRefundedCents;

      let amountCents = context.originalAmountCents;
      let fullyRefundedAfterThis = true;

      if (input.operationType === 'refund') {
        const requested = input.requestedAmountCents;
        amountCents =
          requested == null || Number(requested) <= 0
            ? remainingCents
            : Number(requested);
        if (amountCents <= 0) {
          throw new BadRequestException('requested_amount_cents inválido');
        }
        if (amountCents > remainingCents) {
          throw new BadRequestException(
            'El refund parcial no puede superar el monto original disponible',
          );
        }
        fullyRefundedAfterThis = remainingCents - amountCents === 0;
      }

      const { refundRequestId } = await this.repository.insertRefundRequest({
        tenantId: input.tenantId,
        paymentIntentId: input.paymentIntentId,
        payzenOrderId: context.payzenOrderId,
        billRefundRequestId: input.billRefundRequestId,
        operationType: input.operationType,
        amountCents,
        currency: context.currency,
        reason: input.reason,
        requestedBy: input.requestedBy,
        initialStatus: input.initialStatus,
        client,
      });

      return {
        refundRequestId,
        payzenOrderId: context.payzenOrderId,
        providerOrderId: context.providerOrderId,
        amountCents,
        currency: context.currency,
        fullyRefundedAfterThis,
      };
    });
  }

  private async executeRequest(input: {
    tenantId: string;
    refundRequestId: string;
    operationType: OperationType;
    payzenOrderId: string;
    providerOrderId: string;
    paymentIntentId: string;
    amountCents: number;
    currency: string;
    fullyRefundedAfterThis: boolean;
    actorUserId: string | null;
    reason: string | null;
  }): Promise<ExecuteRefundCancelResult> {
    const execution = await this.payzenTransaction.executeCancelOrRefund({
      operationType: input.operationType,
      transactionUuid: input.providerOrderId,
      transactionType: input.providerOrderId,
      amountCents: input.amountCents,
      currency: input.currency,
      comment: input.reason,
      refundRequestId: input.refundRequestId,
    });

    await this.postgres.withTransaction(async (client) => {
      await this.repository.updateRefundRequestToFinalStatus({
        refundRequestId: input.refundRequestId,
        tenantId: input.tenantId,
        status: execution.status,
        providerRefundId: execution.providerRefundId ?? null,
        providerStatus: execution.providerStatus ?? null,
        rawResponse: execution.rawResponse ?? null,
        client,
      });

      if (execution.status === 'approved') {
        const nextInternalStatus =
          input.operationType === 'cancel'
            ? 'cancelled'
            : input.fullyRefundedAfterThis
            ? 'refunded'
            : 'paid';

        await this.repository.updatePaymentOrdersAfterApproved({
          tenantId: input.tenantId,
          payzenOrderId: input.payzenOrderId,
          internalStatus: nextInternalStatus,
          providerStatus: execution.providerStatus ?? null,
          rawResponse: execution.rawResponse ?? null,
          client,
        });

        if (input.operationType === 'cancel' || input.fullyRefundedAfterThis) {
          await this.repository.updatePaymentIntentAfterApproved({
            tenantId: input.tenantId,
            paymentIntentId: input.paymentIntentId,
            newStatus: 'canceled',
            client,
          });
        }
      }
    });

    return {
      refundRequestId: input.refundRequestId,
      operationType: input.operationType,
      status: execution.status,
      payzenOrderId: input.payzenOrderId,
      amountCents: input.amountCents,
      currency: input.currency,
      providerRefundId: execution.providerRefundId ?? null,
      providerStatus: execution.providerStatus ?? null,
    };
  }
}

