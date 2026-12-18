import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../push/push.service';
import { CreateAnnouncementDto } from './dto/create-announcement.dto';
import { UpdateAnnouncementDto } from './dto/update-announcement.dto';

@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  /**
   * Phone alert for a published announcement, for everyone who didn't switch
   * "Announcements & offers" off. The announcement itself always shows in the
   * app and on the website. Announcements scheduled for later get no alert
   * here (nothing runs at the scheduled time yet).
   */
  private alertIfLive(announcement: {
    id: string;
    title: string;
    message: string | null;
    status: string | null;
    scheduled_at: Date | null;
    link_url?: string | null;
  }) {
    const live =
      announcement.status === 'published' &&
      (!announcement.scheduled_at || announcement.scheduled_at <= new Date());
    if (!live) return;
    void this.push.sendToEveryone('announcements', {
      title: announcement.title,
      body: announcement.message ?? '',
      data: { screen: 'notifications', announcementId: announcement.id, link: announcement.link_url ?? null },
    });
  }

  findAll() {
    return this.prisma.announcements.findMany({
      orderBy: {
        created_at: 'desc',
      },
    });
  }

  async findActive() {
    return this.prisma.announcements.findMany({
      where: {
        status: 'published',
        OR: [
          {
            scheduled_at: null,
          },
          {
            scheduled_at: {
              lte: new Date(),
            },
          },
        ],
      },
      orderBy: {
        created_at: 'desc',
      },
    });
  }

  async findOne(id: string) {
    const announcement =
      await this.prisma.announcements.findUnique({
        where: {
          id,
        },
      });

    if (!announcement) {
      throw new NotFoundException(
        'Announcement not found',
      );
    }

    return announcement;
  } 

  async create(createAnnouncementDto: CreateAnnouncementDto) {
    const created = await this.prisma.announcements.create({
      data: {
        title: createAnnouncementDto.title,
        message: createAnnouncementDto.message,
        type: createAnnouncementDto.type ?? 'info',
        link_url:
          createAnnouncementDto.link_url ?? null,
        status:
          createAnnouncementDto.status ?? 'draft',
        scheduled_at:
          createAnnouncementDto.scheduled_at
            ? new Date(createAnnouncementDto.scheduled_at)
            : null,
      },
    });

    this.alertIfLive(created);
    return created;
  }
  
  async update(
    id: string,
    updateAnnouncementDto: UpdateAnnouncementDto,
  ) {
    const existing =
      await this.prisma.announcements.findUnique({
        where: {
          id,
        },
      });

    if (!existing) {
      throw new NotFoundException(
        'Announcement not found',
      );
    }

    const updated = await this.prisma.announcements.update({
      where: {
        id,
      },
      data: {
        ...(updateAnnouncementDto.title !== undefined && {
          title: updateAnnouncementDto.title,
        }),

        ...(updateAnnouncementDto.message !== undefined && {
          message: updateAnnouncementDto.message,
        }),

        ...(updateAnnouncementDto.type !== undefined && {
          type: updateAnnouncementDto.type,
        }),

        ...(updateAnnouncementDto.link_url !== undefined && {
          link_url: updateAnnouncementDto.link_url,
        }),

        ...(updateAnnouncementDto.status !== undefined && {
          status: updateAnnouncementDto.status,
        }),

        ...(updateAnnouncementDto.scheduled_at !== undefined && {
          scheduled_at:
            updateAnnouncementDto.scheduled_at === null
              ? null
              : new Date(updateAnnouncementDto.scheduled_at),
        }),

        updated_at: new Date(),
      },
    });

    // Alert only when it goes live now (a draft being published), not on
    // every edit of an announcement that is already published.
    if (existing.status !== 'published') {
      this.alertIfLive(updated);
    }
    return updated;
  }

  async remove(id: string) {
    const existing =
      await this.prisma.announcements.findUnique({
        where: {
          id,
        },
      });

    if (!existing) {
      throw new NotFoundException(
        'Announcement not found',
      );
    }

    return this.prisma.announcements.delete({
      where: {
        id,
      },
    });
  }
}
