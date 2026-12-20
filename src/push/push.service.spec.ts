import { PushService, categoryForNotificationType } from './push.service';

function makePrisma(opts: { optedOut?: string[]; tokens?: { user_id: string; token: string }[] } = {}) {
  const tokens = opts.tokens ?? [
    { user_id: 'a', token: 'ExponentPushToken[a]' },
    { user_id: 'b', token: 'ExponentPushToken[b]' },
    { user_id: 'c', token: 'ExponentPushToken[c]' },
  ];
  return {
    notification_preferences: {
      findMany: jest.fn(async ({ where }: any) =>
        (opts.optedOut ?? [])
          .filter((id) => !where.user_id?.in || where.user_id.in.includes(id))
          .map((user_id) => ({ user_id })),
      ),
    },
    push_tokens: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        tokens
          .filter((t) => !where?.user_id?.in || where.user_id.in.includes(t.user_id))
          .filter((t) => !where?.user_id?.notIn || !where.user_id.notIn.includes(t.user_id))
          .map((t) => ({ token: t.token })),
      ),
      deleteMany: jest.fn(async () => ({ count: 1 })),
    },
  };
}

describe('PushService', () => {
  let sent: string[][];
  const realFetch = global.fetch;

  beforeEach(() => {
    sent = [];
    global.fetch = jest.fn(async (_url: any, init: any) => {
      const msgs = JSON.parse(init.body);
      sent.push(msgs.map((m: any) => m.to));
      return new Response(JSON.stringify({ data: msgs.map(() => ({ status: 'ok' })) }), { status: 200 });
    }) as any;
  });
  afterAll(() => {
    global.fetch = realFetch;
  });

  it('announcements go to everyone except users who switched them off', async () => {
    const svc = new PushService(makePrisma({ optedOut: ['b'] }) as any);
    await svc.sendToEveryone('announcements', { title: 'T', body: 'B' });
    expect(sent.flat().sort()).toEqual(['ExponentPushToken[a]', 'ExponentPushToken[c]']);
  });

  it('an order update is not sent to a user who switched order updates off', async () => {
    const svc = new PushService(makePrisma({ optedOut: ['a'] }) as any);
    await svc.sendToUsers(['a'], 'order_updates', { title: 'T', body: 'B' });
    expect(sent).toEqual([]);
  });

  it('other users still get their alert', async () => {
    const svc = new PushService(makePrisma({ optedOut: ['a'] }) as any);
    await svc.sendToUsers(['b'], 'order_updates', { title: 'T', body: 'B' });
    expect(sent.flat()).toEqual(['ExponentPushToken[b]']);
  });

  it('no row = every alert', async () => {
    const svc = new PushService(makePrisma() as any);
    await svc.sendToEveryone('announcements', { title: 'T', body: 'B' });
    expect(sent.flat()).toHaveLength(3);
  });

  it('sends in batches of at most 100', async () => {
    const tokens = Array.from({ length: 250 }, (_, i) => ({ user_id: `u${i}`, token: `ExponentPushToken[${i}]` }));
    const svc = new PushService(makePrisma({ tokens }) as any);
    await svc.sendToEveryone('announcements', { title: 'T', body: 'B' });
    expect(sent.map((b) => b.length)).toEqual([100, 100, 50]);
  });

  it('removes tokens of phones that no longer have the app', async () => {
    global.fetch = jest.fn(async (_u: any, init: any) => {
      const msgs = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          data: msgs.map((m: any) =>
            m.to === 'ExponentPushToken[b]'
              ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
              : { status: 'ok' },
          ),
        }),
        { status: 200 },
      );
    }) as any;
    const prisma = makePrisma();
    await new PushService(prisma as any).sendToEveryone('announcements', { title: 'T', body: 'B' });
    expect(prisma.push_tokens.deleteMany).toHaveBeenCalledWith({ where: { token: { in: ['ExponentPushToken[b]'] } } });
  });

  it('never throws, even if Expo or the database fails', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('network down');
    }) as any;
    await expect(new PushService(makePrisma() as any).sendToEveryone('announcements', { title: 'T', body: 'B' })).resolves.toBeUndefined();
    const broken = makePrisma();
    broken.notification_preferences.findMany.mockRejectedValue(new Error('db down'));
    await expect(new PushService(broken as any).sendToUsers(['a'], 'order_updates', { title: 'T', body: 'B' })).resolves.toBeUndefined();
  });

  it('notification type decides the switch: order -> Order updates, anything else -> Announcements & offers', () => {
    expect(categoryForNotificationType('order')).toBe('order_updates');
    expect(categoryForNotificationType('offer')).toBe('announcements');
    expect(categoryForNotificationType(undefined)).toBe('announcements');
  });
});
