import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateSettingDto } from './dto/create-setting.dto';
import { UpdateSettingDto } from './dto/update-setting.dto';
import { UpdateMySettingsDto } from './dto/update-my-settings.dto';

/**
 * Settings anyone may read through GET /settings/public: the shipping fees and
 * the seller details printed on invoices. Every other key stays admin-only.
 */
export const PUBLIC_SETTING_KEYS: readonly string[] = [
  // Shipping
  'shipping_fee',
  'shipping_fee_remote',
  'free_shipping_threshold',
  // Seller details on invoices
  'seller_settings',
  'seller_name',
  'store_name',
  'seller_trade_name',
  'seller_address1',
  'seller_address2',
  'seller_state',
  'seller_state_code',
  'gst_number',
  'cin_number',
  'store_phone',
  'seller_phone',
  'support_email',
  'seller_email',
  'website',
];

const PUBLIC_SELECT = { key: true, value: true, label: true } as const;

@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService) {}

  async getMySettings(userId: string) {
  return this.prisma.public_users.findUnique({
    where: {
      id: userId,
    },
    select: {
      id: true,
      email: true,
      full_name: true,
      grade: true,
      school: true,
      avatar_url: true,
      notifications_enabled: true,
      onboarding_completed: true,
    },
  });
}

async updateMySettings(
  userId: string,
  updateMySettingsDto: UpdateMySettingsDto,
) {
  const user = await this.prisma.public_users.findUnique({
    where: {
      id: userId,
    },
  });

  if (!user) {
    throw new NotFoundException('User not found');
  }

  return this.prisma.public_users.update({
    where: {
      id: userId,
    },
    data: updateMySettingsDto,
    select: {
      id: true,
      email: true,
      full_name: true,
      grade: true,
      school: true,
      avatar_url: true,
      notifications_enabled: true,
      onboarding_completed: true,
    },
  });
}

  findAll(keys?: string[]) {
    return this.prisma.settings.findMany({
      where: keys?.length
        ? {
            key: {
              in: keys,
            },
          }
        : undefined,
      orderBy: {
        key: 'asc',
      },
    });
  }

  /** Public read: only keys in PUBLIC_SETTING_KEYS; others are left out. */
  findPublic(keys?: string[]) {
    const allowed = keys?.length
      ? keys.filter((key) => PUBLIC_SETTING_KEYS.includes(key))
      : [...PUBLIC_SETTING_KEYS];

    if (allowed.length === 0) {
      return Promise.resolve([]);
    }

    return this.prisma.settings.findMany({
      where: { key: { in: allowed } },
      select: PUBLIC_SELECT,
      orderBy: { key: 'asc' },
    });
  }

  /** Public read of one key; a key outside the list answers 404 like a missing one. */
  async findOnePublic(key: string) {
    if (!PUBLIC_SETTING_KEYS.includes(key)) {
      throw new NotFoundException(`Setting '${key}' not found`);
    }

    const setting = await this.prisma.settings.findUnique({
      where: { key },
      select: PUBLIC_SELECT,
    });

    if (!setting) {
      throw new NotFoundException(`Setting '${key}' not found`);
    }

    return setting;
  }

  async findOne(key: string) {
    const setting = await this.prisma.settings.findUnique({
      where: { key },
    });

    if (!setting) {
      throw new NotFoundException(`Setting '${key}' not found`);
    }

    return setting;
  }

  create(createSettingDto: CreateSettingDto) {
    return this.prisma.settings.create({
      data: createSettingDto,
    });
  }

  update(key: string, updateSettingDto: UpdateSettingDto) {
    return this.prisma.settings.update({
      where: { key },
      data: {
        ...updateSettingDto,
        updated_at: new Date(),
      },
    });
  }

  upsert(createSettingDto: CreateSettingDto) {
    return this.prisma.settings.upsert({
      where: {
        key: createSettingDto.key,
      },
      create: createSettingDto,
      update: {
        value: createSettingDto.value,
        label: createSettingDto.label,
        updated_at: new Date(),
      },
    });
  }

  async remove(key: string) {
    const setting = await this.prisma.settings.findUnique({
      where: { key },
    });

    if (!setting) {
      throw new NotFoundException(`Setting '${key}' not found`);
    }

    return this.prisma.settings.delete({
      where: { key },
    });
  }
}