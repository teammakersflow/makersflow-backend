import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { NotificationPreferencesController } from './notification-preferences.controller';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

describe('NotificationPreferencesController', () => {
  const service = { getMine: jest.fn(), updateMine: jest.fn() };
  const controller = new NotificationPreferencesController(service as any);

  it('lives at users/me/... and needs a signed-in user', () => {
    expect(Reflect.getMetadata(PATH_METADATA, NotificationPreferencesController)).toBe(
      'users/me/notification-preferences',
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, NotificationPreferencesController)).toContain(JwtAuthGuard);
  });

  it('always uses the id of the signed-in user', async () => {
    await controller.getMine({ id: 'me' } as any);
    expect(service.getMine).toHaveBeenCalledWith('me');
    await controller.updateMine({ id: 'me' } as any, { announcements: false });
    expect(service.updateMine).toHaveBeenCalledWith('me', { announcements: false });
  });

  it('with the app\'s global pipe: only true/false accepted, unknown fields (like user_id) rejected', async () => {
    // Same options as src/main.ts.
    const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
    const meta = { type: 'body' as const, metatype: UpdateNotificationPreferencesDto };
    await expect(pipe.transform({ order_updates: 'no' }, meta)).rejects.toBeDefined();
    await expect(pipe.transform({ announcements: false, user_id: 'someone-else' }, meta)).rejects.toBeDefined();
    await expect(pipe.transform({ announcements: false }, meta)).resolves.toEqual({ announcements: false });
  });
});
