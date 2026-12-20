/**
 * GET /payments (HTTP): the admin's payments list.
 *
 * Real Nest pipeline, real JWT strategy and guards, REAL PaymentsService;
 * only Prisma is faked. Checks who may call it and the shape the admin
 * Payments page and dashboard read (numbers for amounts, payer in
 * `profiles`, no checkout signature).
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
import { CouponsService } from '../coupons/coupons.service';
import { EnrollmentsService } from '../enrollments/enrollments.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProductsService } from '../products/products.service';
import { OrderNotifierService } from '../push/order-notifier.service';
import { ShippingRatesService } from '../shipping-rates/shipping-rates.service';
import { StorageService } from '../storage/storage.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

const SECRET = 'payments-list-test-secret-not-real';

const ROWS = [
  {
    id: 'p-2',
    user_id: 'u-1',
    razorpay_order_id: 'order_2',
    razorpay_payment_id: null,
    amount: new Prisma.Decimal('499.00'),
    currency: 'INR',
    status: 'failed',
    failure_reason: 'card_declined',
    failure_code: 'BAD_REQUEST_ERROR',
    failure_description: 'Card was declined',
    refund_id: null,
    refund_amount: null,
    refunded_at: null,
    created_at: new Date('2026-12-20T10:00:00Z'),
    updated_at: new Date('2026-12-20T10:00:00Z'),
    users: { email: 'student@example.test', full_name: 'Test Student' },
  },
  {
    id: 'p-1',
    user_id: 'u-1',
    razorpay_order_id: 'order_1',
    razorpay_payment_id: 'pay_1',
    amount: new Prisma.Decimal('1299.50'),
    currency: 'INR',
    status: 'refunded',
    failure_reason: null,
    failure_code: null,
    failure_description: null,
    refund_id: 'rfnd_1',
    refund_amount: new Prisma.Decimal('1299.50'),
    refunded_at: new Date('2026-12-19T10:00:00Z'),
    created_at: new Date('2026-12-18T10:00:00Z'),
    updated_at: new Date('2026-12-19T10:00:00Z'),
    users: null,
  },
];

const prisma: any = {
  payments: { findMany: jest.fn(async () => ROWS) },
  public_users: {
    findUnique: jest.fn(async ({ where }) => ({
      id: where.id,
      email: 'x@example.test',
    })),
  },
};

const as = (role: string) =>
  `Bearer ${jwt.sign(
    { sub: `u-${role}`, email: `${role}@example.test`, role },
    SECRET,
    {
      expiresIn: '5m',
    },
  )}`;

describe('GET /payments (HTTP)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    process.env.RAZORPAY_KEY_ID = 'rzp_test_dummy';
    process.env.RAZORPAY_KEY_SECRET = 'dummy-key-secret';
    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        PassportModule.register({ defaultStrategy: 'jwt' }),
      ],
      controllers: [PaymentsController],
      providers: [
        JwtStrategy,
        RolesGuard,
        PaymentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: StorageService, useValue: {} },
        { provide: EnrollmentsService, useValue: {} },
        { provide: ProductsService, useValue: {} },
        { provide: CouponsService, useValue: {} },
        { provide: ShippingRatesService, useValue: {} },
        {
          provide: OrderNotifierService,
          useValue: { statusChanged: jest.fn() },
        },
      ],
    }).compile();
    app = ref.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('refuses a request without a login (401)', async () => {
    await http().get('/payments').expect(401);
  });

  it('refuses a student (403)', async () => {
    await http()
      .get('/payments')
      .set('Authorization', as('student'))
      .expect(403);
  });

  it('gives an admin every payment, newest first, in the admin page shape', async () => {
    const res = await http()
      .get('/payments')
      .set('Authorization', as('admin'))
      .expect(200);

    expect(prisma.payments.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { created_at: 'desc' } }),
    );
    // The checkout signature is never selected.
    const select = prisma.payments.findMany.mock.calls[0][0].select;
    expect(select.razorpay_signature).toBeUndefined();

    expect(res.body.map((p: any) => p.id)).toEqual(['p-2', 'p-1']);
    expect(res.body[0]).toMatchObject({
      status: 'failed',
      amount: 499,
      refund_amount: null,
      failure_code: 'BAD_REQUEST_ERROR',
      profiles: { email: 'student@example.test', full_name: 'Test Student' },
    });
    expect(res.body[1]).toMatchObject({
      status: 'refunded',
      amount: 1299.5,
      refund_amount: 1299.5,
      profiles: null,
    });
    expect(typeof res.body[0].amount).toBe('number');
    expect(res.body[0]).not.toHaveProperty('users');
    expect(res.body[0]).not.toHaveProperty('razorpay_signature');
  });
});
