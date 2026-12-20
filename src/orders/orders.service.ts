import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OrderNotifierService } from '../push/order-notifier.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { BulkUpdateOrdersDto } from './dto/bulk-update-orders.dto';
/** Order statuses a student may ask a refund for (same as the website's button). */
export const REFUNDABLE_ORDER_STATUSES = ['paid', 'completed', 'delivered'];

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private prisma: PrismaService,
    private readonly orderNotifier: OrderNotifierService,
  ) {}

  /**
   * A student asks for a refund on one of their own orders.
   * Saves a refund_requests row (status "pending") for the admin to review and
   * marks the order "refund_requested". No money moves here: the admin still
   * refunds through POST /payments/refund/:orderId.
   */
  async requestRefund(userId: string, orderId: string, reason: string) {
    const order = await this.prisma.orders.findFirst({
      where: { id: orderId, user_id: userId },
      select: { id: true, status: true },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (order.status === 'refund_requested') {
      throw new ConflictException(
        'You have already asked for a refund on this order.',
      );
    }

    if (!REFUNDABLE_ORDER_STATUSES.includes(order.status)) {
      throw new ConflictException(
        'A refund can only be requested for a paid or delivered order.',
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Change the status only if it is still refundable, so two clicks at
        // once can't create two requests.
        const changed = await tx.orders.updateMany({
          where: {
            id: orderId,
            user_id: userId,
            status: { in: REFUNDABLE_ORDER_STATUSES },
          },
          data: { status: 'refund_requested', updated_at: new Date() },
        });

        if (changed.count === 0) {
          throw new ConflictException(
            'You have already asked for a refund on this order.',
          );
        }

        await tx.refund_requests.create({
          data: { user_id: userId, order_id: orderId, reason },
        });

        return tx.orders.findFirst({
          where: { id: orderId, user_id: userId },
          include: { order_items: true },
        });
      }).then((updated) => {
        // In-app notice + phone alert (unless "Order updates" is off).
        // Not awaited: the student's request doesn't wait for the alert.
        if (updated) void this.orderNotifier.statusChanged(updated);
        return updated;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        // refund_requests.user_id points at profiles.id: this user has no
        // profiles row.
        this.logger.error(
          `Refund request for order ${orderId} failed: no profiles row for user ${userId}`,
        );
        throw new InternalServerErrorException(
          "We couldn't save your refund request. Please contact support.",
        );
      }
      throw error;
    }
  }

  create(createOrderDto: CreateOrderDto) {
    return this.prisma.orders.create({
      data: createOrderDto,
    });
  }

  async findAll(includeUser = false) {
    if (!includeUser) {
      return this.prisma.orders.findMany();
    }

    const orders = await this.prisma.orders.findMany({
      include: {
        users: {
          select: {
            id: true,
            email: true,
            full_name: true,
          },
        },
      },
    });

    return orders.map(({ users, ...order }) => ({
      ...order,
      user: users,
    }));
  }

  async findMyOrders(userId: string) {
    return this.prisma.orders.findMany({
      where: { user_id: userId },
      include: {
        order_items: true,
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async findMyOrder(userId: string, orderId: string) {
    return this.prisma.orders.findFirst({
      where: {
        id: orderId,
        user_id: userId,
      },
      include: {
        order_items: true,
      },
    });
  }

  findOne(id: string) {
    return this.prisma.orders.findUnique({
      where: { id },
    });
  }

  async update(id: string, updateOrderDto: UpdateOrderDto) {
    const before = updateOrderDto.status !== undefined
      ? await this.prisma.orders.findUnique({ where: { id }, select: { status: true } })
      : null;

    const updated = await this.prisma.orders.update({
      where: { id },
      data: updateOrderDto,
    });

    // Tell the student only when the status really changed.
    if (before && before.status !== updated.status) {
      void this.orderNotifier.statusChanged(updated);
    }
    return updated;
  }

  async bulkUpdate(bulkUpdateOrdersDto: BulkUpdateOrdersDto) {
    const { ids, data } = bulkUpdateOrdersDto;
    const succeeded: string[] = [];
    const failed: { id: string; reason: string }[] = [];

    for (const id of ids) {
      try {
        const before = data.status !== undefined
          ? await this.prisma.orders.findUnique({ where: { id }, select: { status: true } })
          : null;

        const updated = await this.prisma.orders.update({
          where: { id },
          data,
        });

        if (before && before.status !== updated.status) {
          void this.orderNotifier.statusChanged(updated);
        }

        succeeded.push(id);
      } catch (error) {
        failed.push({
          id,
          reason:
            error instanceof Error
              ? error.message
              : 'Failed to update order',
        });
      }
    }

    return {
      succeeded,
      failed,
    };
  }

  remove(id: string) {
    return this.prisma.orders.delete({
      where: { id },
    });
  }
}