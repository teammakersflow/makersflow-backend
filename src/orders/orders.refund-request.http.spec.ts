import { OrderNotifierService } from '../push/order-notifier.service';
/**
 * POST /orders/:id/refund-request (HTTP).
 *
 * Real Nest pipeline, real JWT strategy and guards, the same ValidationPipe
 * settings as main.ts, and the REAL OrdersService. Only Prisma is faked: an
 * in-memory orders table, a refund_requests list, and a $transaction that
 * runs the callback against the same fake.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/require-await --
 * Prisma fakes and supertest bodies are untyped by design. Test-only file. */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';

import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

const SECRET = 'refund-test-secret-not-a-real-key';
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const PAID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const PENDING = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const DELIVERED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const MISSING = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9';

type Order = { id: string; user_id: string; status: string };
let orders: Order[];
let refundRequests: { user_id: string; order_id: string; reason: string }[];
let failRefundInsertWith: Error | null;

const matches = (o: Order, where: any) =>
  (!where.id || o.id === where.id) &&
  (!where.user_id || o.user_id === where.user_id) &&
  (!where.status?.in || where.status.in.includes(o.status));

const prisma: any = {
  orders: {
    findFirst: jest.fn(async ({ where, include }) => {
      const o = orders.find((x) => matches(x, where));
      return o
        ? { ...o, ...(include?.order_items ? { order_items: [] } : {}) }
        : null;
    }),
    updateMany: jest.fn(async ({ where, data }) => {
      const hit = orders.filter((x) => matches(x, where));
      hit.forEach((o) => Object.assign(o, { status: data.status }));
      return { count: hit.length };
    }),
  },
  refund_requests: {
    create: jest.fn(async ({ data }) => {
      if (failRefundInsertWith) throw failRefundInsertWith;
      refundRequests.push(data);
      return { id: 'r1', status: 'pending', ...data };
    }),
  },
};
// The real code runs inside a transaction: give it the same fake, and undo
// order changes if the callback throws (like a real rollback).
prisma.$transaction = jest.fn(async (fn: (tx: any) => Promise<unknown>) => {
  const snapshot = orders.map((o) => ({ ...o }));
  try {
    return await fn(prisma);
  } catch (e) {
    orders = snapshot;
    throw e;
  }
});

const as = (sub: string) =>
  `Bearer ${jwt.sign(
    { sub, email: `${sub}@example.test`, role: 'student' },
    SECRET,
    {
      expiresIn: '5m',
    },
  )}`;

describe('POST /orders/:id/refund-request (HTTP)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const ask = (
    orderId: string,
    user = ALICE,
    body: any = { reason: 'Arrived broken' },
  ) =>
    http()
      .post(`/orders/${orderId}/refund-request`)
      .set('Authorization', as(user))
      .send(body);

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        PassportModule.register({ defaultStrategy: 'jwt' }),
      ],
      controllers: [OrdersController],
      providers: [
        JwtStrategy,
        RolesGuard,
        OrdersService,
        { provide: PrismaService, useValue: prisma },
        { provide: OrderNotifierService, useValue: { statusChanged: jest.fn() } },
      ],
    }).compile();
    app = ref.createNestApplication();
    // Same as main.ts
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    failRefundInsertWith = null;
    refundRequests = [];
    orders = [
      { id: PAID, user_id: ALICE, status: 'paid' },
      { id: PENDING, user_id: ALICE, status: 'pending' },
      { id: DELIVERED, user_id: ALICE, status: 'delivered' },
    ];
  });

  it('saves a pending request and marks the order refund_requested', async () => {
    const res = await ask(PAID, ALICE, { reason: '  Arrived broken  ' }).expect(
      201,
    );
    expect(res.body.status).toBe('refund_requested');
    expect(refundRequests).toEqual([
      { user_id: ALICE, order_id: PAID, reason: 'Arrived broken' },
    ]);
  });

  it('works for a delivered order too', async () => {
    await ask(DELIVERED).expect(201);
    expect(orders.find((o) => o.id === DELIVERED)!.status).toBe(
      'refund_requested',
    );
  });

  it('needs a login', async () => {
    await http()
      .post(`/orders/${PAID}/refund-request`)
      .send({ reason: 'x' })
      .expect(401);
    expect(refundRequests).toHaveLength(0);
  });

  it("can't touch someone else's order (404, nothing changes)", async () => {
    await ask(PAID, BOB).expect(404);
    expect(orders.find((o) => o.id === PAID)!.status).toBe('paid');
    expect(refundRequests).toHaveLength(0);
  });

  it('404 for an order that does not exist', async () => {
    await ask(MISSING).expect(404);
  });

  it('400 for an id that is not a UUID', async () => {
    await ask('me').expect(400);
    expect(prisma.orders.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { reason: '' },
    { reason: '   ' },
    { reason: 'x'.repeat(1001) },
    { reason: 5 },
  ])('400 for a bad reason: %j', async (body) => {
    await ask(PAID, ALICE, body).expect(400);
    expect(refundRequests).toHaveLength(0);
  });

  it('409 for an order that is not paid yet', async () => {
    await ask(PENDING).expect(409);
    expect(refundRequests).toHaveLength(0);
  });

  it('409 when asked twice; only one request is saved', async () => {
    await ask(PAID).expect(201);
    await ask(PAID).expect(409);
    expect(refundRequests).toHaveLength(1);
  });

  it('409 if another request changed the status in between (race)', async () => {
    // findFirst sees "paid", but by the time the update runs it is gone.
    prisma.orders.findFirst.mockImplementationOnce(async () => ({
      id: PAID,
      status: 'paid',
    }));
    orders.find((o) => o.id === PAID)!.status = 'refund_requested';
    await ask(PAID).expect(409);
    expect(refundRequests).toHaveLength(0);
  });

  it('500 with a clear message, and the order is unchanged, when the user has no profiles row', async () => {
    failRefundInsertWith = new Prisma.PrismaClientKnownRequestError('FK', {
      code: 'P2003',
      clientVersion: 'test',
    });
    const res = await ask(PAID).expect(500);
    expect(res.body.message).toMatch(/contact support/i);
    expect(orders.find((o) => o.id === PAID)!.status).toBe('paid');
  });
});
