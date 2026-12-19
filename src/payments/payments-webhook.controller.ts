import {
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';

import { PaymentsService } from './payments.service';

/**
 * Called by Razorpay, not by students, so there is no login guard: the
 * request is proven by its X-Razorpay-Signature header instead. Needs the raw
 * request body (main.ts creates the app with rawBody: true), because the
 * signature is over the exact bytes Razorpay sent.
 */
@Controller('payments')
export class PaymentsWebhookController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('webhook')
  @HttpCode(200)
  @SkipThrottle()
  handle(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string | undefined,
  ) {
    return this.paymentsService.handleWebhook(req.rawBody, signature);
  }
}
