/**
 * Google Play course purchases: verify, grant once, acknowledge, revoke on
 * refund, Pub/Sub notifications and the safety-net sync.
 * Google (GooglePlayClient) and Prisma are fakes; the service is real.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/require-await --
 * Prisma fakes are untyped by design. Test-only file. */
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';

import { EnrollmentsService } from '../enrollments/enrollments.service';
import { OrderNotifierService } from '../push/order-notifier.service';
import {
  GooglePlayClient,
  PlayPurchaseNotFoundError,
} from './google-play.client';
import { GooglePlayConfig, playAccountTag } from './google-play.config';
import { GooglePlayPurchasesService } from './google-play-purchases.service';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'token-abcdefghijklmnop';
const PRODUCT = 'course_arduino_advanced';
const KEY = JSON.stringify({
  client_email: 'sa@example.iam.gserviceaccount.com',
  private_key: 'not-a-real-key',
});
const PUSH_SA = 'pubsub-push@example.iam.gserviceaccount.com';
const AUDIENCE = 'https://api.example.test/payments/google-play/notifications';

const COURSE = {
  id: BigInt(7),
  title: 'Arduino Advanced',
  price: new Prisma.Decimal('999.00'),
  kit_id: 'kit-1',
  is_free: false,
  is_published: true,
};

const googlePurchase = (over: Record<string, any> = {}) => ({
  productLineItem: [
    {
      productId: PRODUCT,
      productOfferDetails: {
        quantity: 1,
        consumptionState: 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED',
      },
    },
  ],
  purchaseStateContext: { purchaseState: 'PURCHASED' },
  orderId: 'GPA.1234-5678',
  obfuscatedExternalAccountId: playAccountTag(USER),
  purchaseCompletionTime: '2026-12-24T10:00:00Z',
  acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
  ...over,
});

function makePrisma() {
  const rows = new Map<string, any>(); // play_purchases by token
  const prisma: any = {
    rows,
    courses: { findUnique: jest.fn(async () => COURSE) },
    play_purchases: {
      findUnique: jest.fn(async ({ where, include }) => {
        const row = where.purchase_token
          ? rows.get(where.purchase_token)
          : [...rows.values()].find((r) => r.id === where.id);
        if (!row) return null;
        return include?.courses ? { ...row, courses: COURSE } : { ...row };
      }),
      upsert: jest.fn(async ({ where, create, update }) => {
        const existing = rows.get(where.purchase_token);
        if (existing) {
          for (const [k, v] of Object.entries(update))
            if (v !== undefined) existing[k] = v;
          return { ...existing };
        }
        const row = {
          id: `pp-${rows.size + 1}`,
          order_id: null,
          acknowledged: false,
          price_micros: null,
          currency: null,
          ...create,
        };
        rows.set(where.purchase_token, row);
        return { ...row };
      }),
      update: jest.fn(async ({ where, data }) => {
        const row = [...rows.values()].find((r) => r.id === where.id);
        Object.assign(row, data);
        return { ...row };
      }),
      findMany: jest.fn(async () =>
        [...rows.values()].filter(
          (r) => r.status === 'purchased' && !r.acknowledged,
        ),
      ),
    },
    orders: {
      create: jest.fn(async ({ data }) => ({ ...data })),
      update: jest.fn(async ({ data }) => data),
    },
    course_purchases: {
      upsert: jest.fn(async () => ({ id: 'cp-1' })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    included_kit_claims: { upsert: jest.fn(async () => ({})) },
    enrollments: { updateMany: jest.fn(async () => ({ count: 1 })) },
    $queryRaw: jest.fn(async () => []),
  };
  prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
  return prisma;
}

describe('GooglePlayPurchasesService', () => {
  let prisma: any;
  let play: {
    getProductPurchase: jest.Mock;
    acknowledge: jest.Mock;
    listVoided: jest.Mock;
  };
  let enrollments: { createPaidEnrollment: jest.Mock };
  let notifier: { statusChanged: jest.Mock };
  let env: Record<string, string | undefined>;
  let service: GooglePlayPurchasesService;

  const dto = (over: Record<string, any> = {}) => ({
    product_id: PRODUCT,
    purchase_token: TOKEN,
    ...over,
  });

  beforeEach(() => {
    prisma = makePrisma();
    play = {
      getProductPurchase: jest.fn(async () => googlePurchase()),
      acknowledge: jest.fn(async () => undefined),
      listVoided: jest.fn(async () => []),
    };
    enrollments = { createPaidEnrollment: jest.fn(async () => ({})) };
    notifier = { statusChanged: jest.fn(async () => undefined) };
    env = {
      GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: KEY,
      GOOGLE_PLAY_RTDN_AUDIENCE: AUDIENCE,
      GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT: PUSH_SA,
    };
    const config = new GooglePlayConfig({
      get: (k: string) => env[k],
    } as unknown as ConfigService);
    service = new GooglePlayPurchasesService(
      prisma,
      config,
      play as unknown as GooglePlayClient,
      enrollments as unknown as EnrollmentsService,
      notifier as unknown as OrderNotifierService,
    );
  });

  describe('config', () => {
    it('reads the key as JSON or base64, and computes a 64-char account tag', () => {
      const viaB64 = new GooglePlayConfig({
        get: (k: string) =>
          k === 'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON'
            ? Buffer.from(KEY).toString('base64')
            : undefined,
      } as unknown as ConfigService);
      expect(viaB64.isConfigured).toBe(true);
      expect(viaB64.packageName).toBe('com.makersflow.app');
      expect(playAccountTag(USER)).toMatch(/^[0-9a-f]{64}$/);
    });

    it('answers 503 until the key is set', async () => {
      env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = undefined;
      await expect(service.verifyForUser(USER, dto())).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(play.getProductPurchase).not.toHaveBeenCalled();
    });
  });

  describe('verifyForUser', () => {
    it('unlocks a paid purchase once: order, course purchase, kit claim, enrolment; then acknowledges', async () => {
      const res = await service.verifyForUser(
        USER,
        dto({
          price_amount_micros: '1199000000',
          currency: 'INR',
          order_id: 'GPA.FAKE-FROM-APP',
        }),
      );

      expect(res).toMatchObject({ status: 'unlocked', course_id: 7 });
      expect(prisma.orders.create).toHaveBeenCalledTimes(1);
      const order = prisma.orders.create.mock.calls[0][0].data;
      expect(order).toMatchObject({
        user_id: USER,
        status: 'paid',
        order_type: 'course',
        payment_provider: 'google_play',
      });
      expect(order.total_amount.toFixed(2)).toBe('1199.00');
      expect(order.items[0]).toMatchObject({
        google_order_id: 'GPA.1234-5678',
        price_source: 'google_play_app',
      });
      expect(prisma.course_purchases.upsert).toHaveBeenCalled();
      expect(prisma.included_kit_claims.upsert).toHaveBeenCalled();
      expect(enrollments.createPaidEnrollment).toHaveBeenCalledWith(
        USER,
        BigInt(7),
        'gplay:pp-1',
        prisma,
      );
      expect(prisma.$queryRaw).toHaveBeenCalled(); // row lock
      expect(play.acknowledge).toHaveBeenCalledWith(PRODUCT, TOKEN);
      expect(prisma.rows.get(TOKEN)).toMatchObject({
        status: 'purchased',
        acknowledged: true,
        order_id: order.id,
      });
      expect(notifier.statusChanged).toHaveBeenCalled();
    });

    it('uses the course price when the app sent no INR price', async () => {
      await service.verifyForUser(USER, dto());
      const order = prisma.orders.create.mock.calls[0][0].data;
      expect(order.total_amount.toFixed(2)).toBe('999.00');
      expect(order.items[0].price_source).toBe('course_price');
    });

    it('drops a malformed optional price instead of failing the purchase', async () => {
      const res = await service.verifyForUser(
        USER,
        dto({ price_amount_micros: 'NaN', currency: 'inr' }),
      );
      expect(res.status).toBe('unlocked');
      const order = prisma.orders.create.mock.calls[0][0].data;
      expect(order.total_amount.toFixed(2)).toBe('999.00');
      expect(prisma.rows.get(TOKEN)).toMatchObject({
        price_micros: null,
        currency: null,
      });
    });

    it('is safe to call again: no second order, no second acknowledge', async () => {
      await service.verifyForUser(USER, dto());
      play.getProductPurchase.mockResolvedValue(
        googlePurchase({
          acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        }),
      );
      const again = await service.verifyForUser(USER, dto());
      expect(again.status).toBe('unlocked');
      expect(prisma.orders.create).toHaveBeenCalledTimes(1);
      expect(play.acknowledge).toHaveBeenCalledTimes(1);
    });

    it('keeps a pending payment pending: nothing unlocked', async () => {
      play.getProductPurchase.mockResolvedValue(
        googlePurchase({ purchaseStateContext: { purchaseState: 'PENDING' } }),
      );
      expect(await service.verifyForUser(USER, dto())).toEqual({
        status: 'pending',
        course_id: 7,
      });
      expect(prisma.orders.create).not.toHaveBeenCalled();
      expect(play.acknowledge).not.toHaveBeenCalled();
    });

    it('refuses a course that is not sold in the app', async () => {
      prisma.courses.findUnique.mockResolvedValue(null);
      await expect(service.verifyForUser(USER, dto())).rejects.toBeInstanceOf(
        BadRequestException,
      );
      prisma.courses.findUnique.mockResolvedValue({ ...COURSE, is_free: true });
      await expect(service.verifyForUser(USER, dto())).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it("refuses another student's purchase (account tag) and a token already claimed by someone else", async () => {
      play.getProductPurchase.mockResolvedValue(
        googlePurchase({ obfuscatedExternalAccountId: playAccountTag(OTHER) }),
      );
      await expect(service.verifyForUser(USER, dto())).rejects.toBeInstanceOf(
        ConflictException,
      );

      prisma.rows.set(TOKEN, {
        id: 'pp-x',
        purchase_token: TOKEN,
        user_id: OTHER,
        course_id: COURSE.id,
        status: 'purchased',
      });
      await expect(service.verifyForUser(USER, dto())).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.orders.create).not.toHaveBeenCalled();
    });

    it('refuses an unknown token, a different product, and a consumed purchase', async () => {
      play.getProductPurchase.mockRejectedValueOnce(
        new PlayPurchaseNotFoundError('nope'),
      );
      await expect(service.verifyForUser(USER, dto())).rejects.toThrow(
        'does not recognise',
      );

      play.getProductPurchase.mockResolvedValueOnce(
        googlePurchase({ productLineItem: [{ productId: 'course_other' }] }),
      );
      await expect(service.verifyForUser(USER, dto())).rejects.toThrow(
        'different product',
      );

      play.getProductPurchase.mockResolvedValueOnce(
        googlePurchase({
          productLineItem: [
            {
              productId: PRODUCT,
              productOfferDetails: {
                consumptionState: 'CONSUMPTION_STATE_CONSUMED',
              },
            },
          ],
        }),
      );
      await expect(service.verifyForUser(USER, dto())).rejects.toThrow(
        'already used',
      );
      expect(prisma.orders.create).not.toHaveBeenCalled();
    });

    it('never unlocks or removes access on an unknown state', async () => {
      play.getProductPurchase.mockResolvedValue(
        googlePurchase({
          purchaseStateContext: { purchaseState: 'PURCHASE_STATE_UNSPECIFIED' },
        }),
      );
      await expect(service.verifyForUser(USER, dto())).rejects.toThrow(
        'unexpected purchase state',
      );
      expect(prisma.orders.create).not.toHaveBeenCalled();
      expect(prisma.enrollments.updateMany).not.toHaveBeenCalled();
    });

    it('does not re-grant a purchase that was already refunded', async () => {
      await service.verifyForUser(USER, dto());
      await service.revoke(TOKEN, 'refunded');
      const res = await service.verifyForUser(USER, dto());
      expect(res.status).toBe('cancelled');
      expect(prisma.orders.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('revoke', () => {
    it("locks the course: purchase refunded, order cancelled, only this purchase's enrolment", async () => {
      await service.verifyForUser(USER, dto());
      const orderId = prisma.rows.get(TOKEN).order_id;

      expect(await service.revoke(TOKEN, 'refunded')).toBe(true);
      expect(prisma.rows.get(TOKEN).status).toBe('refunded');
      expect(prisma.orders.update).toHaveBeenCalledWith({
        where: { id: orderId },
        data: { status: 'cancelled' },
      });
      expect(prisma.course_purchases.updateMany).toHaveBeenCalledWith({
        where: { order_id: orderId },
        data: { access_granted: false, status: 'refunded' },
      });
      expect(prisma.enrollments.updateMany).toHaveBeenCalledWith({
        where: {
          user_id: USER,
          course_id: BigInt(7),
          razorpay_order_id: 'gplay:pp-1',
        },
        data: { payment_status: 'refunded' },
      });

      // Twice is a no-op.
      expect(await service.revoke(TOKEN, 'refunded')).toBe(false);
      expect(await service.revoke('unknown-token-123', 'refunded')).toBe(false);
    });

    it('a refund after a cancellation is recorded as refunded, without revoking twice', async () => {
      await service.verifyForUser(USER, dto());
      expect(await service.revoke(TOKEN, 'cancelled')).toBe(true);
      const refundedAt = prisma.rows.get(TOKEN).refunded_at;
      prisma.orders.update.mockClear();
      prisma.enrollments.updateMany.mockClear();

      expect(await service.revoke(TOKEN, 'refunded')).toBe(false);
      expect(prisma.rows.get(TOKEN).status).toBe('refunded');
      expect(prisma.rows.get(TOKEN).refunded_at).toBe(refundedAt);
      expect(prisma.orders.update).not.toHaveBeenCalled();
      expect(prisma.enrollments.updateMany).not.toHaveBeenCalled();

      // A late "cancelled" never turns a refund back into a cancellation.
      expect(await service.revoke(TOKEN, 'cancelled')).toBe(false);
      expect(prisma.rows.get(TOKEN).status).toBe('refunded');
    });
  });

  describe('handleNotification', () => {
    const push = (note: Record<string, any>) => ({
      message: {
        data: Buffer.from(
          JSON.stringify({ packageName: 'com.makersflow.app', ...note }),
        ).toString('base64'),
      },
    });
    const signedBy = (email: string) =>
      jest.spyOn((service as any).oidc, 'verifyIdToken').mockResolvedValue({
        getPayload: () => ({ email, email_verified: true }),
      });

    it('rejects a push without a valid Google token', async () => {
      await expect(
        service.handleNotification(push({}), undefined),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      signedBy('someone-else@example.com');
      await expect(
        service.handleNotification(push({}), 'Bearer x'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('answers 503 when notifications are not configured', async () => {
      env.GOOGLE_PLAY_RTDN_AUDIENCE = undefined;
      await expect(
        service.handleNotification(push({}), 'Bearer x'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('locks the course on a refund (voided) or a cancellation notification', async () => {
      signedBy(PUSH_SA);
      await service.verifyForUser(USER, dto());
      const res = await service.handleNotification(
        push({
          voidedPurchaseNotification: {
            purchaseToken: TOKEN,
            orderId: 'GPA.1234-5678',
            productType: 2,
          },
        }),
        'Bearer ok',
      );
      expect(res).toEqual({ handled: true, reason: 'refunded' });
      expect(prisma.rows.get(TOKEN).status).toBe('refunded');

      prisma.rows.get(TOKEN).status = 'purchased';
      const res2 = await service.handleNotification(
        push({
          oneTimeProductNotification: {
            purchaseToken: TOKEN,
            notificationType: 2,
            sku: PRODUCT,
          },
        }),
        'Bearer ok',
      );
      expect(res2).toEqual({ handled: true, reason: 'cancelled' });
    });

    it('finishes a pending purchase when Google says it went through', async () => {
      signedBy(PUSH_SA);
      play.getProductPurchase.mockResolvedValueOnce(
        googlePurchase({ purchaseStateContext: { purchaseState: 'PENDING' } }),
      );
      await service.verifyForUser(USER, dto());
      expect(prisma.orders.create).not.toHaveBeenCalled();

      const res = await service.handleNotification(
        push({
          oneTimeProductNotification: {
            purchaseToken: TOKEN,
            notificationType: 1,
            sku: PRODUCT,
          },
        }),
        'Bearer ok',
      );
      expect(res).toEqual({ handled: true, reason: 'purchased' });
      expect(prisma.orders.create).toHaveBeenCalledTimes(1);
      expect(play.acknowledge).toHaveBeenCalledWith(PRODUCT, TOKEN);
    });

    it('ignores other apps, test notifications and unknown purchases', async () => {
      signedBy(PUSH_SA);
      const other = {
        message: {
          data: Buffer.from(
            JSON.stringify({ packageName: 'com.other.app' }),
          ).toString('base64'),
        },
      };
      expect(await service.handleNotification(other, 'Bearer ok')).toEqual({
        handled: false,
        reason: 'other app',
      });
      expect(
        await service.handleNotification(
          push({ testNotification: { version: '1.0' } }),
          'Bearer ok',
        ),
      ).toEqual({
        handled: false,
        reason: 'test notification',
      });
      expect(
        await service.handleNotification(
          push({
            oneTimeProductNotification: {
              purchaseToken: 'zzz-unknown-token',
              notificationType: 1,
            },
          }),
          'Bearer ok',
        ),
      ).toEqual({ handled: false, reason: 'nothing to do' });
    });
  });

  describe('syncVoided', () => {
    it('locks refunded purchases and re-sends failed delivery confirmations', async () => {
      play.acknowledge.mockRejectedValueOnce(new Error('Google down'));
      await service.verifyForUser(USER, dto());
      expect(prisma.rows.get(TOKEN).acknowledged).toBe(false); // ack failed, still unlocked

      const res = await service.syncVoided();
      expect(res).toEqual({ revoked: 0, acknowledged: 1 });
      expect(prisma.rows.get(TOKEN).acknowledged).toBe(true);

      play.listVoided.mockResolvedValue([{ purchaseToken: TOKEN }]);
      expect(await service.syncVoided()).toMatchObject({ revoked: 1 });
      expect(prisma.rows.get(TOKEN).status).toBe('refunded');
    });

    it('does nothing when not configured', async () => {
      env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = undefined;
      expect(await service.syncVoided()).toEqual({
        revoked: 0,
        acknowledged: 0,
      });
      expect(play.listVoided).not.toHaveBeenCalled();
    });
  });
});
