import { Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { PushService } from './push.service';
import { ORDER_STATUS_MESSAGES } from './order-status-messages';

export interface OrderForNotice {
  id: string;
  user_id: string | null;
  status: string | null;
  order_type?: string | null;
}

/**
 * Tells a student their order changed status:
 * 1. saves an in-app notification (Notifications page in the app and on the
 *    website), always;
 * 2. then sends the phone alert, unless they switched "Order updates" off.
 * Never throws, so it can't break the order change that called it.
 */
@Injectable()
export class OrderNotifierService {
  private readonly logger = new Logger(OrderNotifierService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  async statusChanged(order: OrderForNotice): Promise<void> {
    try {
      const message = order.status ? ORDER_STATUS_MESSAGES[order.status] : undefined;
      // Course purchases have nothing to pack or ship.
      if (!message || !order.user_id || order.order_type === 'course') return;

      await this.prisma.notifications.create({
        data: {
          user_id: order.user_id,
          type: 'order',
          title: message.title,
          body: message.body,
          link: '/store/orders',
          is_read: false,
        },
      });

      await this.push.sendToUsers([order.user_id], 'order_updates', {
        title: message.title,
        body: message.body,
        data: { screen: 'orders', orderId: String(order.id), status: order.status },
      });
    } catch (error) {
      this.logger.error(
        `Order ${order.id} notice failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
