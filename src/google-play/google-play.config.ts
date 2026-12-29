import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

/** Service account fields the client needs. Never logged. */
export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

/**
 * Google Play billing settings, all from the environment (Dokploy):
 *
 * - GOOGLE_PLAY_PACKAGE_NAME            the app id (default com.makersflow.app)
 * - GOOGLE_PLAY_SERVICE_ACCOUNT_JSON    the service account key file, as JSON
 *                                       or as base64 of the JSON. A secret.
 * - GOOGLE_PLAY_RTDN_AUDIENCE           the full URL Pub/Sub pushes to; the
 *                                       audience of Google's signed token
 * - GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT    the service account email Pub/Sub
 *                                       signs its push requests with
 *
 * Until the key is set, Google Play routes answer 503 and nothing else
 * changes: Razorpay and the website keep working as before.
 */
@Injectable()
export class GooglePlayConfig {
  constructor(private readonly config: ConfigService) {}

  get packageName(): string {
    return (
      this.config.get<string>('GOOGLE_PLAY_PACKAGE_NAME')?.trim() ||
      'com.makersflow.app'
    );
  }

  /** The service account key, or null when it is missing or unreadable. */
  get serviceAccount(): ServiceAccountKey | null {
    const raw = this.config
      .get<string>('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON')
      ?.trim();
    if (!raw) return null;
    const text = raw.startsWith('{')
      ? raw
      : Buffer.from(raw, 'base64').toString('utf8');
    try {
      const key = JSON.parse(text) as Partial<ServiceAccountKey>;
      if (
        typeof key.client_email !== 'string' ||
        typeof key.private_key !== 'string'
      ) {
        return null;
      }
      return { client_email: key.client_email, private_key: key.private_key };
    } catch {
      return null;
    }
  }

  get isConfigured(): boolean {
    return this.serviceAccount !== null;
  }

  get rtdnAudience(): string | null {
    return this.config.get<string>('GOOGLE_PLAY_RTDN_AUDIENCE')?.trim() || null;
  }

  get rtdnServiceAccount(): string | null {
    return (
      this.config.get<string>('GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT')?.trim() ||
      null
    );
  }
}

/**
 * The account tag the app attaches to a purchase (Play Billing's
 * obfuscatedAccountId): SHA-256 of the student's user id, as 64 lowercase hex
 * characters. One-way, so Google never sees the user id, and the server can
 * check that a purchase belongs to the student who sends it. The app must
 * compute exactly the same value.
 */
export function playAccountTag(userId: string): string {
  return crypto.createHash('sha256').update(userId, 'utf8').digest('hex');
}
