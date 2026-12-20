/**
 * Razorpay webhook: POST /payments/webhook.
 *
 * 1. Service tests: the signature, the event filter and "create the order
 *    exactly once". The order creation itself (createOrderForPayment) is the
 *    same code the app's verify route uses and is covered by its own tests,
 *    so here it is replaced by a spy.
 * 2. One HTTP test through a real Nest app created with rawBody: true (as
 *    main.ts does) and the same ValidationPipe, to prove the signature is
 *    checked over the exact bytes Razorpay sends.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call --
 * Prisma fakes and supertest bodies are untyped by design. Test-only file. */
import {
  BadRequestException,
  INestApplication,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import * as crypto from 'crypto';
import request from 'supertest';

import { CouponsService } from '../coupons/coupons.service';
import { EnrollmentsService } from '../enrollments/enrollments.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProductsService } from '../products/products.service';
import { OrderNotifierService } from '../push/order-notifier.service';
import { ShippingRatesService } from '../shipping-rates/shipping-rates.service';
import { StorageService } from '../storage/storage.service';
import { PaymentsWebhookController } from './payments-webhook.controller';
import { PaymentsService } from './payments.service';

const WEBHOOK_SECRET = 'whsec-test-not-a-real-secret';
const KEY_SECRET = 'key-secret-test-not-real';
const USER = '11111111-1111-4111-8111-111111111111';

const sign = (body: string, secret = WEBHOOK_SECRET) =>
  crypto.createHmac('sha256', secret).update(body).digest('hex');

const paidEvent = (
  event = 'payment.captured',
  orderId = 'order_ABC',
  paymentId = 'pay_XYZ',
) =>
  JSON.stringify({
    entity: 'event',
    event,
    payload: {
      payment: {
        entity: { id: paymentId, order_id: orderId, status: 'captured' },
      },
    },
  });

describe('Razorpay webhook', () => {
  let service: PaymentsService;
  let createOrder: jest.SpyInstance;
  let secretSet: boolean;
  const notifier = { statusChanged: jest.fn() };
  const prisma: any = {
    payments: { findUnique: jest.fn() },
    orders: { findFirst: jest.fn() },
  };
  const config = {
    get: jest.fn((k: string) =>
      k === 'RAZORPAY_KEY_ID'
        ? 'rzp_test_id'
        : k === 'RAZORPAY_KEY_SECRET'
          ? KEY_SECRET
          : k === 'RAZORPAY_WEBHOOK_SECRET' && secretSet
            ? WEBHOOK_SECRET
            : undefined,
    ),
  };
  const pendingPayment = {
    id: 'pay-row-1',
    user_id: USER,
    razorpay_order_id: 'order_ABC',
    status: 'pending',
  };

  const providers = () => [
    PaymentsService,
    { provide: PrismaService, useValue: prisma },
    { provide: ConfigService, useValue: config },
    { provide: StorageService, useValue: {} },
    { provide: EnrollmentsService, useValue: {} },
    { provide: ProductsService, useValue: {} },
    { provide: CouponsService, useValue: {} },
    { provide: ShippingRatesService, useValue: {} },
    { provide: OrderNotifierService, useValue: notifier },
  ];

  beforeEach(async () => {
    jest.clearAllMocks();
    secretSet = true;
    prisma.payments.findUnique.mockResolvedValue(pendingPayment);
    prisma.orders.findFirst.mockResolvedValue(null);
    const ref = await Test.createTestingModule({
      providers: providers(),
    }).compile();
    service = ref.get(PaymentsService);
    createOrder = jest
      .spyOn(service as any, 'createOrderForPayment')
      .mockResolvedValue({
        success: true,
        order: {
          id: 'ord-1',
          user_id: USER,
          status: 'paid',
          order_type: 'product',
        },
      });
  });

  const call = (body: string, signature: string | undefined = sign(body)) =>
    service.handleWebhook(Buffer.from(body), signature);

  it('refuses with 503 until the webhook secret is set, so Razorpay retries', async () => {
    secretSet = false;
    await expect(call(paidEvent())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('rejects a missing signature', async () => {
    await expect(
      service.handleWebhook(Buffer.from(paidEvent()), undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a wrong signature, and one made with another secret', async () => {
    await expect(call(paidEvent(), 'deadbeef')).rejects.toThrow(
      'Invalid webhook signature',
    );
    await expect(
      call(paidEvent(), sign(paidEvent(), 'other-secret')),
    ).rejects.toThrow('Invalid webhook signature');
    expect(prisma.payments.findUnique).not.toHaveBeenCalled();
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('rejects a body changed after signing', async () => {
    const sig = sign(paidEvent());
    await expect(
      call(paidEvent('payment.captured', 'order_OTHER'), sig),
    ).rejects.toThrow('Invalid webhook signature');
  });

  it('ignores events that are not "money received"', async () => {
    const res = await call(paidEvent('payment.failed'));
    expect(res).toEqual({
      handled: false,
      reason: 'ignored event payment.failed',
    });
    expect(prisma.payments.findUnique).not.toHaveBeenCalled();
  });

  it('ignores a payment this server never created', async () => {
    prisma.payments.findUnique.mockResolvedValue(null);
    const res = await call(paidEvent());
    expect(res).toEqual({ handled: false, reason: 'unknown order' });
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('does nothing when the app already confirmed the payment', async () => {
    prisma.payments.findUnique.mockResolvedValue({
      ...pendingPayment,
      status: 'captured',
    });
    expect(await call(paidEvent())).toEqual({
      handled: false,
      reason: 'already confirmed',
    });

    prisma.payments.findUnique.mockResolvedValue(pendingPayment);
    prisma.orders.findFirst.mockResolvedValue({ id: 'ord-existing' });
    expect(await call(paidEvent())).toEqual({
      handled: false,
      reason: 'already confirmed',
    });

    expect(createOrder).not.toHaveBeenCalled();
    expect(notifier.statusChanged).not.toHaveBeenCalled();
  });

  it('creates the order for the payment owner, then sends "payment confirmed"', async () => {
    const res = await call(paidEvent());
    expect(res).toEqual({ handled: true, order_id: 'ord-1' });
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(createOrder).toHaveBeenCalledWith(USER, pendingPayment, {
      razorpay_order_id: 'order_ABC',
      razorpay_payment_id: 'pay_XYZ',
    });
    expect(notifier.statusChanged).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'ord-1', status: 'paid' }),
    );
  });

  it('handles order.paid the same way', async () => {
    expect(await call(paidEvent('order.paid'))).toEqual({
      handled: true,
      order_id: 'ord-1',
    });
  });

  it('treats a duplicate-order error as already confirmed (app verified at the same moment)', async () => {
    createOrder.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    expect(await call(paidEvent())).toEqual({
      handled: false,
      reason: 'already confirmed',
    });
    expect(notifier.statusChanged).not.toHaveBeenCalled();
  });

  it('throws any other failure so Razorpay retries later', async () => {
    createOrder.mockRejectedValue(new Error('storage down'));
    await expect(call(paidEvent())).rejects.toThrow('storage down');
  });

  it('the app verify route also sends "payment confirmed" after creating the order', async () => {
    const body = 'order_ABC|pay_XYZ';
    const sig = crypto
      .createHmac('sha256', KEY_SECRET)
      .update(body)
      .digest('hex');
    const res = await service.verifyPayment(USER, {
      razorpay_order_id: 'order_ABC',
      razorpay_payment_id: 'pay_XYZ',
      razorpay_signature: sig,
    });
    expect(res.order?.id).toBe('ord-1');
    expect(createOrder).toHaveBeenCalledWith(
      USER,
      pendingPayment,
      expect.objectContaining({ razorpay_signature: sig }),
    );
    expect(notifier.statusChanged).toHaveBeenCalledTimes(1);
  });

  describe('over HTTP', () => {
    let app: INestApplication;

    beforeEach(async () => {
      const ref = await Test.createTestingModule({
        controllers: [PaymentsWebhookController],
        providers: providers(),
      }).compile();
      app = ref.createNestApplication({ rawBody: true });
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          transform: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.init();
      const svc: any = app.get(PaymentsService);
      createOrder = jest.spyOn(svc, 'createOrderForPayment').mockResolvedValue({
        success: true,
        order: { id: 'ord-1', user_id: USER, status: 'paid' },
      });
    });
    afterEach(() => app.close());

    // Razorpay's own formatting (spaces) must survive: the signature is over
    // these exact bytes, not over a re-serialised object.
    const body = paidEvent().replace(/,/g, ', ');

    it('accepts a correctly signed request without a login', async () => {
      const res = await request(app.getHttpServer())
        .post('/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', sign(body))
        .send(body);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ handled: true, order_id: 'ord-1' });
      expect(createOrder).toHaveBeenCalledTimes(1);
    });

    it('rejects a wrongly signed request with 400', async () => {
      const res = await request(app.getHttpServer())
        .post('/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', sign(body, 'wrong'))
        .send(body);
      expect(res.status).toBe(400);
      expect(createOrder).not.toHaveBeenCalled();
    });
  });
});
