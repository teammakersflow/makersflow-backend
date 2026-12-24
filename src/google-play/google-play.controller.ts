import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { VerifyPlayPurchaseDto } from './dto/verify-play-purchase.dto';
import { GooglePlayPurchasesService } from './google-play-purchases.service';

@Controller('payments/google-play')
export class GooglePlayController {
  constructor(private readonly purchases: GooglePlayPurchasesService) {}

  /**
   * The app reports a Google Play course purchase. Returns
   * { status: 'owned' | 'pending' | 'cancelled', course_id, order_id? }.
   * Safe to call again for the same purchase (restore on launch).
   */
  @Post('verify')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  verify(
    @CurrentUser() user: { id?: string } | undefined,
    @Body() dto: VerifyPlayPurchaseDto,
  ) {
    if (!user?.id) throw new UnauthorizedException();
    return this.purchases.verifyForUser(user.id, dto);
  }

  /**
   * Google Pub/Sub push (real-time developer notifications). No login: the
   * request is proven by Google's signed token in the Authorization header.
   */
  @Post('notifications')
  @HttpCode(200)
  @SkipThrottle()
  notifications(
    @Body() body: Record<string, unknown>,
    @Headers('authorization') authorization: string | undefined,
  ) {
    return this.purchases.handleNotification(body, authorization);
  }
}
