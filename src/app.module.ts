import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { RefundCancelModule } from './refund_cancel/refund-cancel.module';

@Module({
  imports: [RefundCancelModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
