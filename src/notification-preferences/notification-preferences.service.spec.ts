import { Test, TestingModule } from '@nestjs/testing';

import { PrismaService } from '../prisma/prisma.service';
import { NotificationPreferencesService } from './notification-preferences.service';

describe('NotificationPreferencesService', () => {
  let service: NotificationPreferencesService;
  const prisma = {
    notification_preferences: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationPreferencesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(NotificationPreferencesService);
  });

  it('returns both on for a user who never saved preferences', async () => {
    prisma.notification_preferences.findUnique.mockResolvedValue(null);
    await expect(service.getMine('u1')).resolves.toEqual({ order_updates: true, announcements: true });
    expect(prisma.notification_preferences.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { user_id: 'u1' } }),
    );
  });

  it('returns the saved preferences', async () => {
    prisma.notification_preferences.findUnique.mockResolvedValue({ order_updates: true, announcements: false });
    await expect(service.getMine('u1')).resolves.toEqual({ order_updates: true, announcements: false });
  });

  it('first save: creates a row with defaults plus the change, for the signed-in user only', async () => {
    prisma.notification_preferences.upsert.mockResolvedValue({ order_updates: true, announcements: false });
    await service.updateMine('u1', { announcements: false });
    const arg = prisma.notification_preferences.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ user_id: 'u1' });
    expect(arg.create).toEqual({ user_id: 'u1', order_updates: true, announcements: false });
    expect(arg.update).toEqual(expect.objectContaining({ announcements: false }));
    expect(arg.update).not.toHaveProperty('order_updates');
  });

  it('a later save changes only the fields that were sent', async () => {
    prisma.notification_preferences.upsert.mockResolvedValue({ order_updates: false, announcements: false });
    await service.updateMine('u2', { order_updates: false });
    const arg = prisma.notification_preferences.upsert.mock.calls[0][0];
    expect(arg.update).toEqual(expect.objectContaining({ order_updates: false }));
    expect(arg.update).not.toHaveProperty('announcements');
    expect(arg.update.updated_at).toBeInstanceOf(Date);
  });

  it('an empty body changes nothing but still answers with the current values', async () => {
    prisma.notification_preferences.upsert.mockResolvedValue({ order_updates: true, announcements: true });
    await expect(service.updateMine('u1', {})).resolves.toEqual({ order_updates: true, announcements: true });
    const arg = prisma.notification_preferences.upsert.mock.calls[0][0];
    expect(Object.keys(arg.update)).toEqual(['updated_at']);
  });
});
