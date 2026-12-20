import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';

export interface NotificationPreferences {
  order_updates: boolean;
  announcements: boolean;
}

/** A user who never changed anything gets every push alert. */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  order_updates: true,
  announcements: true,
};

/**
 * Which kinds of PUSH alerts a user wants on their phone. These choices never
 * hide anything from the in-app Notifications page; the Supabase push
 * functions read the same table to skip phones that opted out.
 */
@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async getMine(userId: string): Promise<NotificationPreferences> {
    const row = await this.prisma.notification_preferences.findUnique({
      where: { user_id: userId },
      select: { order_updates: true, announcements: true },
    });

    return row ?? { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }

  async updateMine(
    userId: string,
    dto: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferences> {
    // Only the fields that were sent change; the rest keep their value
    // (or the default, the first time).
    const changes: Partial<NotificationPreferences> = {};
    if (typeof dto.order_updates === 'boolean') changes.order_updates = dto.order_updates;
    if (typeof dto.announcements === 'boolean') changes.announcements = dto.announcements;

    return this.prisma.notification_preferences.upsert({
      where: { user_id: userId },
      create: {
        user_id: userId,
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        ...changes,
      },
      update: {
        ...changes,
        updated_at: new Date(),
      },
      select: { order_updates: true, announcements: true },
    });
  }
}
