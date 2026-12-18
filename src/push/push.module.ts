import { Global, Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module';
import { PushService } from './push.service';
import { OrderNotifierService } from './order-notifier.service';

// Global so orders, notifications and announcements can all send alerts.
@Global()
@Module({
  imports: [PrismaModule],
  providers: [PushService, OrderNotifierService],
  exports: [PushService, OrderNotifierService],
})
export class PushModule {}
