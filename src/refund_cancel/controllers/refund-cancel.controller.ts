import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { CancelPaymentDto } from '../dtos/cancel-payment.dto';
import { RefundPaymentDto } from '../dtos/refund-payment.dto';
import { ApproveRefundDto } from '../dtos/approve-refund.dto';
import { RefundCancelService } from '../services/refund-cancel.service';
import {
  ExecuteRefundCancelResult,
  RefundRequestDetails,
} from '../interfaces/refund-cancel.types';

@Controller()
export class RefundCancelController {
  constructor(
    private readonly refundCancelService: RefundCancelService,
  ) {}

  @Post('payments/:id/cancel')
  cancelPayment(
    @Param('id') paymentIntentId: string,
    @Body() input: CancelPaymentDto,
    @Headers('x-tenant-id') tenantId: string | undefined,
  ): Promise<ExecuteRefundCancelResult> {
    return this.refundCancelService.cancelPayment({
      tenantId: this.requireTenantId(tenantId),
      paymentIntentId,
      reason: input.reason ?? null,
      requestedBy: input.requested_by ?? null,
    });
  }

  @Post('payments/:id/refund')
  refundPayment(
    @Param('id') paymentIntentId: string,
    @Body() input: RefundPaymentDto,
    @Headers('x-tenant-id') tenantId: string | undefined,
  ): Promise<ExecuteRefundCancelResult> {
    return this.refundCancelService.requestRefund({
      tenantId: this.requireTenantId(tenantId),
      paymentIntentId,
      requestedAmountCents: input.requested_amount_cents ?? null,
      reason: input.reason ?? null,
      requestedBy: input.requested_by ?? null,
      billRefundRequestId: input.bill_refund_request_id ?? null,
      requireApproval: input.require_approval ?? true,
    });
  }

  @Get('refunds/:id')
  getRefund(
    @Param('id') refundId: string,
    @Headers('x-tenant-id') tenantId: string | undefined,
  ): Promise<RefundRequestDetails> {
    return this.refundCancelService.getRefund({
      tenantId: this.requireTenantId(tenantId),
      refundRequestId: refundId,
    });
  }

  @Patch('refunds/:id/approve')
  approveRefund(
    @Param('id') refundId: string,
    @Body() input: ApproveRefundDto,
    @Headers('x-tenant-id') tenantId: string | undefined,
  ): Promise<ExecuteRefundCancelResult> {
    return this.refundCancelService.approveRefund({
      tenantId: this.requireTenantId(tenantId),
      refundRequestId: refundId,
      approvedBy: input.approved_by,
      reason: input.reason ?? null,
    });
  }

  private requireTenantId(tenantId: string | undefined): string {
    const parsed = tenantId?.trim();
    if (!parsed) {
      throw new BadRequestException(
        'x-tenant-id es requerido (simula tenant_id desde middleware)',
      );
    }
    return parsed;
  }
}

