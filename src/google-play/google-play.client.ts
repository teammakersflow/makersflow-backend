import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JWT } from 'google-auth-library';

import { GooglePlayConfig } from './google-play.config';

const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const API =
  'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

/** The fields of Google's ProductPurchaseV2 that this backend reads. */
export interface ProductPurchaseV2 {
  productLineItem?: Array<{
    productId?: string;
    productOfferDetails?: {
      quantity?: number;
      refundableQuantity?: number;
      consumptionState?: string;
    };
  }>;
  /** purchaseState: PURCHASED, CANCELLED or PENDING */
  purchaseStateContext?: { purchaseState?: string };
  testPurchaseContext?: { fopType?: string };
  orderId?: string;
  obfuscatedExternalAccountId?: string;
  purchaseCompletionTime?: string;
  acknowledgementState?: string;
}

export interface VoidedPurchase {
  purchaseToken?: string;
  orderId?: string;
  voidedTimeMillis?: string;
}

/** Google answered "no such purchase" (bad or foreign token). */
export class PlayPurchaseNotFoundError extends Error {}

/**
 * Thin client for the Google Play Developer API: read a one-time purchase,
 * confirm delivery (acknowledge), list refunded purchases. Signs in with the
 * service account from GooglePlayConfig. The key is never logged.
 */
@Injectable()
export class GooglePlayClient {
  private readonly logger = new Logger(GooglePlayClient.name);
  private jwt: JWT | null = null;

  constructor(private readonly config: GooglePlayConfig) {}

  private auth(): JWT {
    if (this.jwt) return this.jwt;
    const key = this.config.serviceAccount;
    if (!key) {
      throw new ServiceUnavailableException(
        'Google Play billing is not configured',
      );
    }
    this.jwt = new JWT({
      email: key.client_email,
      key: key.private_key,
      scopes: [SCOPE],
    });
    return this.jwt;
  }

  private app(): string {
    return `${API}/${encodeURIComponent(this.config.packageName)}`;
  }

  /** purchases.productsv2.getproductpurchasev2 */
  async getProductPurchase(purchaseToken: string): Promise<ProductPurchaseV2> {
    try {
      const res = await this.auth().request<ProductPurchaseV2>({
        url: `${this.app()}/purchases/productsv2/tokens/${encodeURIComponent(purchaseToken)}`,
        method: 'GET',
      });
      return res.data;
    } catch (error) {
      const status = httpStatus(error);
      if (status === 404 || status === 410 || status === 400) {
        throw new PlayPurchaseNotFoundError(
          'Google Play does not know this purchase',
        );
      }
      this.logger.error(
        `Google Play purchase lookup failed (HTTP ${status ?? '?'})`,
      );
      throw error;
    }
  }

  /** purchases.products.acknowledge: tells Google the course was delivered. */
  async acknowledge(productId: string, purchaseToken: string): Promise<void> {
    await this.auth().request({
      url: `${this.app()}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`,
      method: 'POST',
      data: {},
    });
  }

  /** purchases.voidedpurchases.list since `startTimeMillis`, all pages. */
  async listVoided(startTimeMillis: number): Promise<VoidedPurchase[]> {
    const all: VoidedPurchase[] = [];
    let token: string | undefined;
    for (let page = 0; page < 50; page++) {
      const params = new URLSearchParams({
        startTime: String(startTimeMillis),
        maxResults: '1000',
      });
      if (token) params.set('token', token);
      const res = await this.auth().request<{
        voidedPurchases?: VoidedPurchase[];
        tokenPagination?: { nextPageToken?: string };
      }>({
        url: `${this.app()}/purchases/voidedpurchases?${params.toString()}`,
        method: 'GET',
      });
      all.push(...(res.data.voidedPurchases ?? []));
      token = res.data.tokenPagination?.nextPageToken;
      if (!token) break;
    }
    return all;
  }
}

function httpStatus(error: unknown): number | undefined {
  const e = error as {
    status?: number;
    response?: { status?: number };
    code?: number | string;
  };
  if (typeof e?.response?.status === 'number') return e.response.status;
  if (typeof e?.status === 'number') return e.status;
  if (typeof e?.code === 'number') return e.code;
  return undefined;
}
