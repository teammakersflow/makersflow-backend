import { OrderNotifierService } from './order-notifier.service';

describe('OrderNotifierService', () => {
  const make = () => {
    const prisma = { notifications: { create: jest.fn(async () => ({})) } };
    const push = { sendToUsers: jest.fn(async () => undefined) };
    return { prisma, push, svc: new OrderNotifierService(prisma as any, push as any) };
  };

  it('always saves the in-app notification, then asks for the phone alert', async () => {
    const { prisma, push, svc } = make();
    await svc.statusChanged({ id: 'o1', user_id: 'u1', status: 'shipped', order_type: 'product' });
    expect(prisma.notifications.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ user_id: 'u1', type: 'order', title: 'Order Shipped', link: '/store/orders' }),
    });
    expect(push.sendToUsers).toHaveBeenCalledWith(['u1'], 'order_updates', expect.objectContaining({ title: 'Order Shipped' }));
    // in-app row is written before the alert is sent
    expect(prisma.notifications.create.mock.invocationCallOrder[0]).toBeLessThan(push.sendToUsers.mock.invocationCallOrder[0]);
  });

  it('nothing for statuses without a message, course orders or missing user', async () => {
    const { prisma, push, svc } = make();
    await svc.statusChanged({ id: 'o', user_id: 'u', status: 'pending' });
    await svc.statusChanged({ id: 'o', user_id: 'u', status: 'shipped', order_type: 'course' });
    await svc.statusChanged({ id: 'o', user_id: null, status: 'shipped' });
    expect(prisma.notifications.create).not.toHaveBeenCalled();
    expect(push.sendToUsers).not.toHaveBeenCalled();
  });

  it('never throws', async () => {
    const { prisma, svc } = make();
    prisma.notifications.create.mockRejectedValue(new Error('db down'));
    await expect(svc.statusChanged({ id: 'o', user_id: 'u', status: 'packed' })).resolves.toBeUndefined();
  });
});
