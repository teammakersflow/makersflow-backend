import { OrdersService } from '../orders/orders.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AnnouncementsService } from '../announcements/announcements.service';

const flush = () => new Promise((r) => setImmediate(r));

describe('alerts are triggered by the right changes', () => {
  it('admin order update: notice only when the status really changes', async () => {
    const prisma: any = {
      orders: {
        findUnique: jest.fn(async () => ({ status: 'paid' })),
        update: jest.fn(async ({ data }: any) => ({ id: 'o1', user_id: 'u1', status: data.status ?? 'paid', order_type: 'product' })),
      },
    };
    const notifier = { statusChanged: jest.fn(async () => undefined) };
    const svc = new OrdersService(prisma, notifier as any);

    await svc.update('o1', { status: 'shipped' } as any);
    expect(notifier.statusChanged).toHaveBeenCalledWith(expect.objectContaining({ status: 'shipped' }));

    notifier.statusChanged.mockClear();
    await svc.update('o1', { status: 'paid' } as any); // same as before
    await svc.update('o1', { tracking_number: 'X' } as any); // no status in the change
    expect(notifier.statusChanged).not.toHaveBeenCalled();
  });

  it('bulk update tells each order whose status changed', async () => {
    const prisma: any = {
      orders: {
        findUnique: jest.fn(async ({ where }: any) => ({ status: where.id === 'o2' ? 'packed' : 'paid' })),
        update: jest.fn(async ({ where, data }: any) => ({ id: where.id, user_id: 'u', status: data.status, order_type: 'product' })),
      },
    };
    const notifier = { statusChanged: jest.fn(async () => undefined) };
    await new OrdersService(prisma, notifier as any).bulkUpdate({ ids: ['o1', 'o2'], data: { status: 'packed' } } as any);
    expect(notifier.statusChanged).toHaveBeenCalledTimes(1);
    expect(notifier.statusChanged).toHaveBeenCalledWith(expect.objectContaining({ id: 'o1' }));
  });

  it('admin notification: saved, then a phone alert in the matching topic', async () => {
    const created = { id: 'n1', user_id: 'u1', type: 'order', title: 'Hi', body: 'There', link: '/store/orders' };
    const prisma: any = { notifications: { create: jest.fn(async () => created) } };
    const push = { sendToUsers: jest.fn(async () => undefined) };
    const result = await new NotificationsService(prisma, push as any).create({ user_id: 'u1', type: 'order', title: 'Hi' } as any);
    expect(result).toBe(created);
    expect(push.sendToUsers).toHaveBeenCalledWith(['u1'], 'order_updates', expect.objectContaining({ title: 'Hi', body: 'There' }));
  });

  it('announcements: alert when published now; not for drafts, future schedules or edits of a published one', async () => {
    const push = { sendToEveryone: jest.fn(async () => undefined) };
    const store: any = {};
    const prisma: any = {
      announcements: {
        create: jest.fn(async ({ data }: any) => ({ id: 'a1', ...data })),
        findUnique: jest.fn(async () => store.existing),
        update: jest.fn(async ({ data }: any) => ({ ...store.existing, ...data })),
        updateMany: jest.fn(async ({ where }: any) => {
          store.sent = store.sent ?? new Set();
          if (store.sent.has(where.id)) return { count: 0 };
          store.sent.add(where.id);
          return { count: 1 };
        }),
      },
    };
    const svc = new AnnouncementsService(prisma, push as any);

    await svc.create({ title: 'Draft', message: 'm' } as any);
    await svc.create({ title: 'Later', message: 'm', status: 'published', scheduled_at: new Date(Date.now() + 3600e3).toISOString() } as any);
    expect(push.sendToEveryone).not.toHaveBeenCalled();

    await svc.create({ title: 'Now', message: 'm', status: 'published' } as any);
    expect(push.sendToEveryone).toHaveBeenCalledTimes(1);
    expect(push.sendToEveryone).toHaveBeenCalledWith('announcements', expect.objectContaining({ title: 'Now' }));

    push.sendToEveryone.mockClear();
    store.existing = { id: 'a2', title: 'D', message: 'm', status: 'draft', scheduled_at: null };
    await svc.update('a2', { status: 'published' } as any);
    expect(push.sendToEveryone).toHaveBeenCalledTimes(1);

    push.sendToEveryone.mockClear();
    store.existing = { id: 'a3', title: 'P', message: 'm', status: 'published', scheduled_at: null };
    await svc.update('a3', { title: 'Typo fixed' } as any);
    expect(push.sendToEveryone).not.toHaveBeenCalled();
    await flush();
  });

  it('announcements: a scheduled announcement alerts exactly once when its time comes', async () => {
    const push = { sendToEveryone: jest.fn(async () => undefined) };
    const sent = new Set<string>();
    const due = { id: 's1', title: 'Scheduled', message: 'm', status: 'published', scheduled_at: new Date(Date.now() - 60e3), link_url: null };
    const prisma: any = {
      announcements: {
        // Keeps returning it, as if two server copies saw it at the same time.
        findMany: jest.fn(async () => [due]),
        updateMany: jest.fn(async ({ where }: any) => {
          if (sent.has(where.id)) return { count: 0 };
          sent.add(where.id);
          return { count: 1 };
        }),
      },
    };
    const svc = new AnnouncementsService(prisma, push as any);

    await svc.sendDueScheduledAlerts();
    await svc.sendDueScheduledAlerts();
    await flush();

    expect(push.sendToEveryone).toHaveBeenCalledTimes(1);
    expect(push.sendToEveryone).toHaveBeenCalledWith('announcements', expect.objectContaining({ title: 'Scheduled' }));
    const where = prisma.announcements.findMany.mock.calls[0][0].where;
    expect(where.status).toBe('published');
    expect(where.push_sent_at).toBeNull();
    expect(where.scheduled_at.gte).toBeInstanceOf(Date);
  });
});
