import { IsBoolean, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({ description: 'Push alerts for order status changes' })
  @IsOptional()
  @IsBoolean()
  order_updates?: boolean;

  @ApiPropertyOptional({ description: 'Push alerts for announcements and offers' })
  @IsOptional()
  @IsBoolean()
  announcements?: boolean;
}
