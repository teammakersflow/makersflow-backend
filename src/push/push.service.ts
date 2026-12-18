import { Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';

export type PushCategory = 'order_updates' | 'announcements';

export interface PushMessage {
  title: string;
  body: string;
  /** Opens the right screen when the alert is tapped (read by the app). */
  data?: Record<string, unknown>;
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_BATCH_SIZE = 100; // Expo accepts at most 100 messages per request

/** Which switch in the app controls a notification of this type. */
export function categoryForNotificationType(type: string | null | undefined): PushCategory {
  return type === 'order' ? 'order_updates' : 'announcements';
}

/**
 * Sends PUSH alerts to phones (Expo push service).
 *
 * - Only the alert is affected: callers save the in-app notification first,
 *   so it shows in the app and on the website whatever the user chose.
 * - Users who switched a topic off in the app (notification_preferences) get
 *   no alert for it. No row = every alert.
 * - Never throws: a failed alert must not fail the order update, announcement
 *   or notification that triggered it.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Alert specific users (for example the owner of an order). */
  async sendToUsers(userIds: string[], category: PushCategory, message: PushMessage): Promise<void> {
    const ids = [...new Set(userIds.filter(Boolean))];
    if (ids.length === 0) return;
    try {
      const optedOut = await this.optedOutUserIds(category, ids);
      const rows = await this.prisma.push_tokens.findMany({
        where: { user_id: { in: ids.filter((id) => !optedOut.has(id)) } },
        select: { token: true },
      });
      await this.send(rows.map((r) => r.token), message);
    } catch (error) {
      this.logger.error(`Push to users failed (${category}): ${errorText(error)}`);
    }
  }

  /** Alert everyone who has the app (announcements). */
  async sendToEveryone(category: PushCategory, message: PushMessage): Promise<void> {
    try {
      const optedOut = await this.optedOutUserIds(category);
      const rows = await this.prisma.push_tokens.findMany({
        where: optedOut.size > 0 ? { user_id: { notIn: [...optedOut] } } : undefined,
        select: { token: true },
      });
      await this.send(rows.map((r) => r.token), message);
    } catch (error) {
      this.logger.error(`Push to everyone failed (${category}): ${errorText(error)}`);
    }
  }

  /** Users who switched this topic off. */
  private async optedOutUserIds(category: PushCategory, among?: string[]): Promise<Set<string>> {
    const rows = await this.prisma.notification_preferences.findMany({
      where: {
        [category]: false,
        ...(among ? { user_id: { in: among } } : {}),
      },
      select: { user_id: true },
    });
    return new Set(rows.map((r) => r.user_id));
  }

  private async send(tokens: string[], message: PushMessage): Promise<void> {
    const unique = [...new Set(tokens.filter((t) => typeof t === 'string' && t.startsWith('ExponentPushToken')))];
    if (unique.length === 0) return;

    let sent = 0;
    const deadTokens: string[] = [];

    for (let i = 0; i < unique.length; i += EXPO_BATCH_SIZE) {
      const batch = unique.slice(i, i + EXPO_BATCH_SIZE);
      const res = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(
          batch.map((to) => ({
            to,
            title: message.title,
            body: message.body,
            data: message.data ?? {},
            sound: 'default',
            priority: 'high',
            channelId: 'default',
          })),
        ),
      });

      if (!res.ok) {
        this.logger.warn(`Expo push API answered ${res.status} for ${batch.length} alert(s)`);
        continue;
      }

      const json: any = await res.json().catch(() => null);
      const tickets: any[] = Array.isArray(json?.data) ? json.data : [];
      tickets.forEach((ticket, idx) => {
        if (ticket?.status === 'ok') sent++;
        // The app was removed or the token expired: stop sending to it.
        else if (ticket?.details?.error === 'DeviceNotRegistered') deadTokens.push(batch[idx]);
      });
    }

    if (deadTokens.length > 0) {
      await this.prisma.push_tokens
        .deleteMany({ where: { token: { in: deadTokens } } })
        .catch((e) => this.logger.warn(`Could not remove old push tokens: ${errorText(e)}`));
    }
    this.logger.log(`Push: ${sent}/${unique.length} alert(s) accepted by Expo`);
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
