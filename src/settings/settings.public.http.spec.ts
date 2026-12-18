/**
 * Settings access (HTTP): the public routes return only PUBLIC_SETTING_KEYS,
 * and every other route keeps its guard.
 *
 * Real Nest pipeline, real JWT strategy and guards, REAL SettingsService;
 * only Prisma is faked with an in-memory settings table.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/require-await --
 * Prisma fakes and supertest bodies are untyped by design. Test-only file. */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';

import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

const SECRET = 'settings-test-secret-not-a-real-key';

const TABLE = [
  {
    key: 'shipping_fee',
    value: '79',
    label: 'Shipping fee',
    updated_at: new Date(0),
  },
  {
    key: 'free_shipping_threshold',
    value: '999',
    label: null,
    updated_at: new Date(0),
  },
  {
    key: 'gst_number',
    value: '36ABCDE1234F1Z5',
    label: null,
    updated_at: new Date(0),
  },
  {
    key: 'razorpay_webhook_note',
    value: 'admin only',
    label: null,
    updated_at: new Date(0),
  },
  {
    key: 'invoice_seq_2026',
    value: '41',
    label: null,
    updated_at: new Date(0),
  },
];

const pick = (row: any, select?: any) =>
  select
    ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]))
    : row;

const prisma: any = {
  settings: {
    findMany: jest.fn(async ({ where, select }) =>
      TABLE.filter((r) => !where?.key?.in || where.key.in.includes(r.key))
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((r) => pick(r, select)),
    ),
    findUnique: jest.fn(async ({ where, select }) => {
      const r = TABLE.find((x) => x.key === where.key);
      return r ? pick(r, select) : null;
    }),
  },
  public_users: {
    findUnique: jest.fn(async ({ where }) => ({
      id: where.id,
      email: 'a@example.test',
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

describe('Settings routes (HTTP)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        PassportModule.register({ defaultStrategy: 'jwt' }),
      ],
      controllers: [SettingsController],
      providers: [
        JwtStrategy,
        RolesGuard,
        SettingsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    app = ref.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /settings/public (no login)', () => {
    it('returns only public keys, without updated_at', async () => {
      const res = await http().get('/settings/public').expect(200);
      expect(res.body.map((r: any) => r.key)).toEqual([
        'free_shipping_threshold',
        'gst_number',
        'shipping_fee',
      ]);
      expect(res.body[0]).toEqual({
        key: 'free_shipping_threshold',
        value: '999',
        label: null,
      });
    });

    it('drops non-public keys from ?keys=', async () => {
      const res = await http()
        .get(
          '/settings/public?keys=shipping_fee,razorpay_webhook_note,invoice_seq_2026',
        )
        .expect(200);
      expect(res.body.map((r: any) => r.key)).toEqual(['shipping_fee']);
    });

    it('returns [] when only non-public keys are asked for', async () => {
      await http()
        .get('/settings/public?keys=invoice_seq_2026')
        .expect(200, []);
    });
  });

  describe('GET /settings/public/:key (no login)', () => {
    it('returns a public key', async () => {
      await http().get('/settings/public/shipping_fee').expect(200, {
        key: 'shipping_fee',
        value: '79',
        label: 'Shipping fee',
      });
    });

    it('404 for a key outside the list, even if it exists', async () => {
      await http().get('/settings/public/razorpay_webhook_note').expect(404);
    });

    it('404 for a public key with no row', async () => {
      await http().get('/settings/public/seller_name').expect(404);
    });
  });

  describe('admin routes stay admin-only', () => {
    it.each(['/settings', '/settings/shipping_fee'])(
      '%s: 401 with no login',
      async (url) => {
        await http().get(url).expect(401);
      },
    );

    it.each(['/settings', '/settings/shipping_fee'])(
      '%s: 403 for a student',
      async (url) => {
        await http().get(url).set('Authorization', as('student')).expect(403);
      },
    );

    it('admin still gets every setting', async () => {
      const res = await http()
        .get('/settings')
        .set('Authorization', as('admin'))
        .expect(200);
      expect(res.body).toHaveLength(TABLE.length);
    });

    it.each([
      ['post', '/settings'],
      ['post', '/settings/upsert'],
      ['patch', '/settings/shipping_fee'],
      ['delete', '/settings/shipping_fee'],
    ])('%s %s: 403 for a student', async (method, url) => {
      await (http() as any)
        [method](url)
        .set('Authorization', as('student'))
        .send({ key: 'shipping_fee', value: '0' })
        .expect(403);
    });
  });

  describe('/settings/me', () => {
    it('401 with no login', async () => {
      await http().get('/settings/me').expect(401);
    });

    it('works for a student', async () => {
      await http()
        .get('/settings/me')
        .set('Authorization', as('student'))
        .expect(200);
    });
  });
});
