import { Injectable } from '@nestjs/common';
import { OperationType } from '../../interfaces/refund-cancel.types';
import { URL } from 'node:url';

export interface CancelOrRefundExecutionInput {
  operationType: OperationType;
  transactionUuid: string; // PayZen: uuid
  transactionType: string; // PayZen: type
  amountCents: number;
  currency: string;
  comment: string | null;
  // Solo para trazabilidad en modo simulación.
  refundRequestId?: string;
}

export interface CancelOrRefundExecutionResult {
  status: 'approved' | 'rejected' | 'failed';
  providerRefundId?: string | null;
  providerStatus?: string | null;
  rawResponse?: unknown;
}

@Injectable()
export class PayzenTransactionService {
  async executeCancelOrRefund(
    input: CancelOrRefundExecutionInput,
  ): Promise<CancelOrRefundExecutionResult> {
    const baseUrl = (process.env.PAYZEN_ADAPTER_BASE_URL ?? '').trim();
    if (!baseUrl) {
      return {
        status: 'failed',
        providerRefundId: null,
        providerStatus: null,
        rawResponse: {
          error: 'PAYZEN_ADAPTER_BASE_URL no configurado',
        },
      };
    }

    const endpoint =
      input.operationType === 'cancel'
        ? '/payments/cancel-transaction'
        : '/payments/refund-transaction';

    const url = new URL(endpoint, baseUrl).toString();
    const body = this.buildAdapterPayload(input);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      const responseBody = await response.json().catch(() => null);
      if (!response.ok) {
        return {
          status: 'failed',
          providerRefundId: null,
          providerStatus: null,
          rawResponse: {
            httpStatus: response.status,
            body: responseBody,
          },
        };
      }

      const providerStatus =
        input.operationType === 'cancel' ? 'CANCELLED' : 'REFUNDED';

      return {
        status: 'approved',
        providerRefundId: this.extractProviderRefundId(responseBody),
        providerStatus,
        rawResponse: responseBody,
      };
    } catch (err) {
      return {
        status: 'failed',
        providerRefundId: null,
        providerStatus: null,
        rawResponse: {
          error: (err as Error).message,
        },
      };
    }
  }

  private buildAdapterPayload(input: CancelOrRefundExecutionInput) {
    if (input.operationType === 'cancel') {
      return {
        uuid: input.transactionUuid,
        comment: input.comment ?? undefined,
      };
    }

    return {
      uuid: input.transactionUuid,
      amount: input.amountCents,
      currency: input.currency,
      mid: null,
      comment: input.comment ?? undefined,
    };
  }

  private extractProviderRefundId(responseBody: any): string | null {
    const answer = responseBody?.answer;
    if (!answer || typeof answer !== 'object') return null;

    const candidate =
      answer.transactionUuid ??
      answer.refundUuid ??
      answer.uuid ??
      answer.ticket ??
      null;

    return candidate ? String(candidate) : null;
  }
}

