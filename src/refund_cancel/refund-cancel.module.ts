import { Module } from '@nestjs/common';
import { RefundCancelController } from './controllers/refund-cancel.controller';
import { RefundCancelService } from './services/refund-cancel.service';
import { RefundCancelRepository } from './repositories/refund-cancel.repository';
import { PostgresService } from '../common/database/postgres.service';
import { PayzenTransactionService } from './services/payzen/payzen-transaction.service';

@Module({
  controllers: [RefundCancelController],
  providers: [
    RefundCancelService,
    RefundCancelRepository,
    PostgresService,
    PayzenTransactionService,
  ],
})
export class RefundCancelModule {}

