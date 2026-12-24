/**
 * Google Play routes over HTTP: real Nest pipeline, real JWT strategy and
 * guards, the app's ValidationPipe settings; the purchase service is a fake.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/require-await --
 * supertest bodies are untyped by design. Test-only file. */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';

import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { GooglePlayController } from './google-play.controller';
import { GooglePlayPurchasesService } from './google-play-purchases.service';

const SECRET = 'google-play-http-test-secret-not-real';
const USER = '11111111-1111-4111-8111-111111111111';
const bearer = `Bearer ${jwt.sign({ sub: USER, email: 's@example.test', role: 'student' }, SECRET, { expiresIn: '5m' })}`;

describe('Google Play routes (HTTP)', () => {
  let app: INestApplication;
  const purchases = {
    verifyForUser: jest.fn(async () => ({
      status: 'owned',
      course_id: '7',
      order_id: 'o-1',
    })),
    handleNotification: jest.fn(async () => ({
      handled: true,
      reason: 'refunded',
    })),
  };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        PassportModule.register({ defaultStrategy: 'jwt' }),
      ],
      controllers: [GooglePlayController],
      providers: [
        JwtStrategy,
        { provide: GooglePlayPurchasesService, useValue: purchases },
        {
          provide: PrismaService,
          useValue: {
            public_users: {
              findUnique: async ({ where }: any) => ({ id: where.id }),
            },
          },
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
  afterAll(() => app.close());
  beforeEach(() => jest.clearAllMocks());

  const good = {
    product_id: 'course_arduino_advanced',
    purchase_token: 'token-abcdefghijklmnop',
  };

  it('verify needs a login', async () => {
    await http().post('/payments/google-play/verify').send(good).expect(401);
    expect(purchases.verifyForUser).not.toHaveBeenCalled();
  });

  it('verify rejects a bad product ID, a short token and unknown fields', async () => {
    for (const body of [
      { ...good, product_id: 'Course-UPPER' },
      { ...good, purchase_token: 'short' },
      { ...good, userId: 'someone-else' },
    ]) {
      await http()
        .post('/payments/google-play/verify')
        .set('Authorization', bearer)
        .send(body)
        .expect(400);
    }
    expect(purchases.verifyForUser).not.toHaveBeenCalled();
  });

  it('verify does not refuse a purchase over a malformed optional price', async () => {
    await http()
      .post('/payments/google-play/verify')
      .set('Authorization', bearer)
      .send({ ...good, price_amount_micros: 'NaN', currency: 'inr' })
      .expect(200);
    expect(purchases.verifyForUser).toHaveBeenCalled();
  });

  it('verify passes the logged-in student and the purchase to the service', async () => {
    const res = await http()
      .post('/payments/google-play/verify')
      .set('Authorization', bearer)
      .send({
        ...good,
        order_id: 'GPA.123',
        price_amount_micros: '1199000000',
        currency: 'INR',
      })
      .expect(200);
    expect(res.body).toEqual({
      status: 'owned',
      course_id: '7',
      order_id: 'o-1',
    });
    expect(purchases.verifyForUser).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ ...good, currency: 'INR' }),
    );
  });

  it("notifications need no login and pass Google's token through to be checked", async () => {
    const body = {
      message: { data: 'e30=', messageId: '1' },
      subscription: 'projects/x/subscriptions/y',
    };
    await http()
      .post('/payments/google-play/notifications')
      .set('Authorization', 'Bearer google-signed')
      .send(body)
      .expect(200);
    expect(purchases.handleNotification).toHaveBeenCalledWith(
      body,
      'Bearer google-signed',
    );
  });
});
