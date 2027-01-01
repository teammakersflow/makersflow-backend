import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OAuth2Client } from 'google-auth-library';
import * as crypto from 'crypto';

import { EnrollmentsService } from '../enrollments/enrollments.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrderNotifierService } from '../push/order-notifier.service';
import {
  GooglePlayClient,
  PlayPurchaseNotFoundError,
  ProductPurchaseV2,
} from './google-play.client';
import { GooglePlayConfig, playAccountTag } from './google-play.config';
import { VerifyPlayPurchaseDto } from './dto/verify-play-purchase.dto';

/** What the app gets back from POST /payments/google-play/verify. */
export type PlayVerifyResult =
  | { status: 'unlocked'; course_id: number; order_id: string | null }
  | { status: 'pending'; course_id: number }
  | { status: 'cancelled'; course_id: number };

const ACKNOWLEDGED = 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';

/** The parts of a Google Play developer notification this backend reads. */
interface PlayNotification {
  packageName?: string;
  testNotification?: unknown;
  voidedPurchaseNotification?: { purchaseToken?: unknown };
  oneTimeProductNotification?: {
    purchaseToken?: unknown;
    notificationType?: unknown;
  };
}

/** Reference stored on the enrolment, so a refund only removes this access. */
const enrollmentRef = (playPurchaseId: string) => `gplay:${playPurchaseId}`;

/**
 * Courses bought in the app through Google Play billing.
 *
 * - verifyForUser: the app reports a purchase; Google is asked whether it is
 *   real, then the course is unlocked once (order, course purchase, kit claim,
 *   enrolment, same records as a website course purchase) and Google is told
 *   it was delivered (acknowledge; Google refunds after 3 days without it).
 * - handleNotification: Google's Pub/Sub push (real-time developer
 *   notifications): a cancelled or refunded purchase locks the course again.
 * - syncVoided: safety net for missed notifications; also re-sends any
 *   delivery confirmation that failed.
 *
 * A purchase is never trusted from the app alone, and access is only removed
 * from the enrolment this purchase created.
 */
@Injectable()
export class GooglePlayPurchasesService {
  private readonly logger = new Logger(GooglePlayPurchasesService.name);
  private readonly oidc = new OAuth2Client();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: GooglePlayConfig,
    private readonly play: GooglePlayClient,
    private readonly enrollments: EnrollmentsService,
    private readonly orderNotifier: OrderNotifierService,
  ) {}

  private requireConfigured() {
    if (!this.config.isConfigured) {
      throw new ServiceUnavailableException(
        'Google Play billing is not configured',
      );
    }
  }

  // ─────────────────────────────────────────────
  // VERIFY (from the app)
  // ─────────────────────────────────────────────

  async verifyForUser(
    userId: string,
    dto: VerifyPlayPurchaseDto,
  ): Promise<PlayVerifyResult> {
    this.requireConfigured();

    const course = await this.prisma.courses.findUnique({
      where: { play_product_id: dto.product_id },
      select: {
        id: true,
        title: true,
        price: true,
        kit_id: true,
        is_free: true,
        is_published: true,
      },
    });
    if (!course || course.is_published !== true || course.is_free !== false) {
      throw new BadRequestException('This course is not sold in the app');
    }

    const known = await this.prisma.play_purchases.findUnique({
      where: { purchase_token: dto.purchase_token },
    });
    if (known && known.user_id !== userId) {
      throw new ConflictException('This purchase belongs to another account');
    }
    if (known && known.course_id !== course.id) {
      throw new BadRequestException('This purchase is for a different course');
    }

    let purchase: ProductPurchaseV2;
    try {
      purchase = await this.play.getProductPurchase(dto.purchase_token);
    } catch (error) {
      if (error instanceof PlayPurchaseNotFoundError) {
        throw new BadRequestException(
          'Google Play does not recognise this purchase',
        );
      }
      throw error;
    }

    const lines = purchase.productLineItem ?? [];
    const line = lines.find((l) => l.productId === dto.product_id);
    if (!line || lines.length !== 1) {
      throw new BadRequestException('This purchase is for a different product');
    }
    const quantity = line.productOfferDetails?.quantity ?? 1;
    if (quantity !== 1) {
      throw new BadRequestException('Unexpected purchase quantity');
    }
    if (purchase.obfuscatedExternalAccountId !== playAccountTag(userId)) {
      throw new ConflictException('This purchase belongs to another account');
    }
    if (
      line.productOfferDetails?.consumptionState ===
      'CONSUMPTION_STATE_CONSUMED'
    ) {
      throw new BadRequestException('This purchase was already used');
    }

    const state = purchase.purchaseStateContext?.purchaseState;
    // Optional and only for the admin's order amount: a bad value is dropped.
    const priceMicros =
      dto.price_amount_micros && /^\d{1,15}$/.test(dto.price_amount_micros)
        ? BigInt(dto.price_amount_micros)
        : null;
    const currency =
      dto.currency && /^[A-Z]{3}$/.test(dto.currency) ? dto.currency : null;
    const row = await this.prisma.play_purchases.upsert({
      where: { purchase_token: dto.purchase_token },
      create: {
        purchase_token: dto.purchase_token,
        product_id: dto.product_id,
        google_order_id: purchase.orderId ?? null,
        user_id: userId,
        course_id: course.id,
        status: state === 'CANCELLED' ? 'cancelled' : 'pending',
        is_test: Boolean(purchase.testPurchaseContext),
        price_micros: priceMicros,
        currency,
      },
      update: {
        google_order_id: purchase.orderId ?? undefined,
        ...(priceMicros !== null
          ? { price_micros: priceMicros, currency }
          : {}),
      },
    });

    if (state === 'PENDING') {
      return { status: 'pending', course_id: Number(course.id) };
    }
    if (state === 'CANCELLED') {
      await this.revoke(row.purchase_token, 'cancelled');
      return { status: 'cancelled', course_id: Number(course.id) };
    }
    if (state !== 'PURCHASED') {
      // An unknown state never unlocks and never removes access.
      throw new BadRequestException(
        'Google Play reports an unexpected purchase state',
      );
    }
    if (row.status === 'refunded' || row.status === 'cancelled') {
      // Google still says PURCHASED, but we already took access away after a
      // refund notification. Never re-grant from a stale read.
      return { status: 'cancelled', course_id: Number(course.id) };
    }

    const orderId = await this.grant(row.id, userId, course, purchase);
    await this.ensureAcknowledged(
      row.id,
      dto.product_id,
      dto.purchase_token,
      purchase,
    );
    return {
      status: 'unlocked',
      course_id: Number(course.id),
      order_id: orderId,
    };
  }

  /**
   * Unlocks the course once per purchase. A row lock on the purchase makes a
   * second, simultaneous call wait and then see the order already created.
   */
  private async grant(
    playPurchaseId: string,
    userId: string,
    course: {
      id: bigint;
      title: string;
      price: Prisma.Decimal | null;
      kit_id: string | null;
    },
    purchase: ProductPurchaseV2,
  ): Promise<string | null> {
    const order = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.play_purchases WHERE id = ${playPurchaseId}::uuid FOR UPDATE`;
      const current = await tx.play_purchases.findUnique({
        where: { id: playPurchaseId },
      });
      if (!current) throw new BadRequestException('Purchase record missing');
      if (current.order_id) return null; // already granted

      const total =
        current.price_micros !== null && current.currency === 'INR'
          ? new Prisma.Decimal(current.price_micros.toString())
              .div(1_000_000)
              .toDecimalPlaces(2)
          : (course.price ?? new Prisma.Decimal(0)).toDecimalPlaces(2);

      const created = await tx.orders.create({
        data: {
          id: crypto.randomUUID(),
          user_id: userId,
          total_amount: total,
          subtotal: total,
          tax_amount: new Prisma.Decimal(0),
          discount_amount: new Prisma.Decimal(0),
          status: 'paid',
          order_type: 'course',
          payment_provider: 'google_play',
          items: [
            {
              course_id: Number(course.id),
              title: course.title,
              quantity: 1,
              unit_price: total.toFixed(2),
              price_source:
                current.price_micros !== null
                  ? 'google_play_app'
                  : 'course_price',
              google_order_id: purchase.orderId ?? null,
              test_purchase: current.is_test,
            },
          ] as Prisma.InputJsonValue,
        },
      });

      const coursePurchase = await tx.course_purchases.upsert({
        where: { user_id_course_id: { user_id: userId, course_id: course.id } },
        create: {
          user_id: userId,
          course_id: course.id,
          order_id: created.id,
          amount_paid: total,
          access_granted: true,
          status: 'active',
        },
        update: {
          order_id: created.id,
          access_granted: true,
          status: 'active',
        },
      });

      if (course.kit_id) {
        await tx.included_kit_claims.upsert({
          where: { course_purchase_id: coursePurchase.id },
          create: {
            user_id: userId,
            course_purchase_id: coursePurchase.id,
            kit_id: course.kit_id,
            status: 'pending',
          },
          update: {},
        });
      }

      await this.enrollments.createPaidEnrollment(
        userId,
        course.id,
        enrollmentRef(playPurchaseId),
        tx,
      );

      await tx.play_purchases.update({
        where: { id: playPurchaseId },
        data: {
          status: 'purchased',
          order_id: created.id,
          purchased_at: purchase.purchaseCompletionTime
            ? new Date(purchase.purchaseCompletionTime)
            : new Date(),
        },
      });
      return created;
    });

    if (order) {
      void this.orderNotifier.statusChanged(order);
      return order.id;
    }
    const existing = await this.prisma.play_purchases.findUnique({
      where: { id: playPurchaseId },
      select: { order_id: true },
    });
    return existing?.order_id ?? null;
  }

  /** Confirms delivery to Google. A failure is logged and retried by syncVoided. */
  private async ensureAcknowledged(
    playPurchaseId: string,
    productId: string,
    purchaseToken: string,
    purchase?: ProductPurchaseV2,
  ) {
    try {
      if (purchase?.acknowledgementState !== ACKNOWLEDGED) {
        await this.play.acknowledge(productId, purchaseToken);
      }
      await this.prisma.play_purchases.update({
        where: { id: playPurchaseId },
        data: { acknowledged: true },
      });
    } catch (error) {
      this.logger.error(
        `Google Play acknowledge failed for purchase ${playPurchaseId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  // ─────────────────────────────────────────────
  // REVOKE (refund or cancellation)
  // ─────────────────────────────────────────────

  /**
   * Locks the course again. Only touches records this purchase created: the
   * enrolment is changed only if it still carries this purchase's reference,
   * so a course also bought on the website keeps its access.
   */
  async revoke(
    purchaseToken: string,
    reason: 'refunded' | 'cancelled',
  ): Promise<boolean> {
    const row = await this.prisma.play_purchases.findUnique({
      where: { purchase_token: purchaseToken },
    });
    if (!row || row.status === 'refunded') return false;
    if (row.status === 'cancelled') {
      // A refund can arrive as "cancelled" first and as a voided purchase
      // second. Access is already removed; only record that it was a refund.
      if (reason === 'refunded') {
        await this.prisma.play_purchases.update({
          where: { id: row.id },
          data: { status: 'refunded' },
        });
      }
      return false;
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.play_purchases.update({
        where: { id: row.id },
        data: { status: reason, refunded_at: new Date() },
      });
      if (row.order_id) {
        await tx.orders.update({
          where: { id: row.order_id },
          data: { status: 'cancelled' },
        });
        await tx.course_purchases.updateMany({
          where: { order_id: row.order_id },
          data: { access_granted: false, status: 'refunded' },
        });
      }
      await tx.enrollments.updateMany({
        where: {
          user_id: row.user_id,
          course_id: row.course_id,
          razorpay_order_id: enrollmentRef(row.id),
        },
        data: { payment_status: 'refunded' },
      });
    });
    this.logger.log(
      `Google Play purchase ${row.id} ${reason}: course access removed`,
    );
    return true;
  }

  // ─────────────────────────────────────────────
  // NOTIFICATIONS (Google Pub/Sub push)
  // ─────────────────────────────────────────────

  /** Checks the push really comes from Google's Pub/Sub, signed for our URL. */
  async verifyPushToken(authorization: string | undefined): Promise<void> {
    const audience = this.config.rtdnAudience;
    const expectedEmail = this.config.rtdnServiceAccount;
    if (!audience || !expectedEmail) {
      throw new ServiceUnavailableException(
        'Google Play notifications are not configured',
      );
    }
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice(7)
      : null;
    if (!token) throw new UnauthorizedException('Missing push token');
    try {
      const ticket = await this.oidc.verifyIdToken({
        idToken: token,
        audience,
      });
      const payload = ticket.getPayload();
      if (
        !payload ||
        payload.email !== expectedEmail ||
        payload.email_verified !== true
      ) {
        throw new Error('wrong signer');
      }
    } catch {
      throw new UnauthorizedException('Invalid push token');
    }
  }

  /**
   * One Pub/Sub push. Returns a short status; any thrown error makes Pub/Sub
   * retry later, so only transient failures throw.
   */
  async handleNotification(body: unknown, authorization: string | undefined) {
    this.requireConfigured();
    await this.verifyPushToken(authorization);

    const data = (body as { message?: { data?: unknown } })?.message?.data;
    if (typeof data !== 'string')
      return { handled: false, reason: 'no message' };

    let note: PlayNotification;
    try {
      note = JSON.parse(
        Buffer.from(data, 'base64').toString('utf8'),
      ) as PlayNotification;
    } catch {
      return { handled: false, reason: 'unreadable message' };
    }
    if (note?.packageName !== this.config.packageName) {
      return { handled: false, reason: 'other app' };
    }
    if (note.testNotification)
      return { handled: false, reason: 'test notification' };

    const voided = note.voidedPurchaseNotification;
    if (voided && typeof voided.purchaseToken === 'string') {
      const done = await this.revoke(voided.purchaseToken, 'refunded');
      return {
        handled: done,
        reason: done ? 'refunded' : 'unknown or already refunded',
      };
    }

    const oneTime = note.oneTimeProductNotification;
    if (oneTime && typeof oneTime.purchaseToken === 'string') {
      // 2 = ONE_TIME_PRODUCT_CANCELED
      if (Number(oneTime.notificationType) === 2) {
        const done = await this.revoke(oneTime.purchaseToken, 'cancelled');
        return {
          handled: done,
          reason: done ? 'cancelled' : 'unknown or already cancelled',
        };
      }
      // 1 = ONE_TIME_PRODUCT_PURCHASED. The app reports purchases itself
      // (and restores them on launch); here only a purchase we already know
      // is finished, e.g. a pending UPI payment that has now gone through.
      const row = await this.prisma.play_purchases.findUnique({
        where: { purchase_token: oneTime.purchaseToken },
        include: {
          courses: {
            select: { id: true, title: true, price: true, kit_id: true },
          },
        },
      });
      if (!row || row.status !== 'pending')
        return { handled: false, reason: 'nothing to do' };
      const purchase = await this.play.getProductPurchase(row.purchase_token);
      if (purchase.purchaseStateContext?.purchaseState !== 'PURCHASED') {
        return { handled: false, reason: 'not purchased yet' };
      }
      if (
        purchase.obfuscatedExternalAccountId !== playAccountTag(row.user_id)
      ) {
        return { handled: false, reason: 'account mismatch' };
      }
      await this.grant(row.id, row.user_id, row.courses, purchase);
      await this.ensureAcknowledged(
        row.id,
        row.product_id,
        row.purchase_token,
        purchase,
      );
      return { handled: true, reason: 'purchased' };
    }

    return { handled: false, reason: 'not a one-time product notification' };
  }

  // ─────────────────────────────────────────────
  // SAFETY NET (scheduled)
  // ─────────────────────────────────────────────

  /** Refunds from the last 30 days, and any delivery confirmation that failed. */
  async syncVoided(
    nowMs = Date.now(),
  ): Promise<{ revoked: number; acknowledged: number }> {
    if (!this.config.isConfigured) return { revoked: 0, acknowledged: 0 };

    let revoked = 0;
    const voided = await this.play.listVoided(nowMs - 30 * 24 * 60 * 60 * 1000);
    for (const v of voided) {
      if (v.purchaseToken && (await this.revoke(v.purchaseToken, 'refunded')))
        revoked++;
    }

    let acknowledged = 0;
    const unacked = await this.prisma.play_purchases.findMany({
      where: { status: 'purchased', acknowledged: false },
      select: { id: true, product_id: true, purchase_token: true },
      take: 200,
    });
    for (const p of unacked) {
      try {
        const purchase = await this.play.getProductPurchase(p.purchase_token);
        await this.ensureAcknowledged(
          p.id,
          p.product_id,
          p.purchase_token,
          purchase,
        );
        acknowledged++;
      } catch (error) {
        this.logger.error(
          `Google Play recheck failed for purchase ${p.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return { revoked, acknowledged };
  }
}
