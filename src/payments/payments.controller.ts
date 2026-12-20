import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  NotFoundException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';

import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PaymentsService } from './payments.service';
import { CreateRazorpayOrderDto } from './dto/create-razorpay-order.dto';
import { VerifyPaymentDto } from './dto/verify-payment.dto';
import { StorageService } from '../storage/storage.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateRefundDto } from './dto/create-refund.dto';

@ApiTags('Payments')
@ApiBearerAuth()
@Controller('payments')
@UseGuards(JwtAuthGuard)
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly storageService: StorageService,
  ) {}

  /**
   * Admin: every payment, newest first, with the payer's email and name.
   * Used by the admin Payments page and the dashboard (failed payments,
   * refunds, captured revenue).
   */
  @Get()
  @UseGuards(RolesGuard)
  @Roles('admin')
  listForAdmin() {
    return this.paymentsService.listForAdmin();
  }

  /**
   * Create Razorpay order
   */
  @Post('create-order')
  async createRazorpayOrder(
    @Req() req: Request,
    @Body() dto: CreateRazorpayOrderDto,
  ) {
    const userId = (req as any).user?.id;

    if (!userId) {
      throw new UnauthorizedException(
        'User is not authenticated. Please login first.',
      );
    }

    return this.paymentsService.createRazorpayOrder(userId, dto);
  }

  /**
   * Verify Razorpay payment
   */
  @Post('verify')
  async verifyPayment(
    @Req() req: Request,
    @Body() dto: VerifyPaymentDto,
  ) {
    const userId = (req as any).user?.id;

    if (!userId) {
      throw new UnauthorizedException(
        'User is not authenticated. Please login first.',
      );
    }

    return this.paymentsService.verifyPayment(userId, dto);
  }

  /**
   * Download user's invoice
   */
  @Get('invoice/:invoiceId')
  async downloadInvoice(
    @Req() req: Request,
    @Param('invoiceId') invoiceId: string,
    @Res() res: Response,
  ) {
    const userId = (req as any).user?.id;

    if (!userId) {
      throw new UnauthorizedException(
        'User is not authenticated. Please login first.',
      );
    }

    const invoice =
      await this.paymentsService.getInvoiceById(invoiceId, userId);

    if (!invoice || !invoice.invoice_key) {
      throw new NotFoundException('Invoice not found');
    }

    const downloadUrl =
      await this.storageService.getInvoiceDownloadUrl(
        invoice.invoice_key,
        `${invoice.invoice_number}.pdf`,
      );

    return res.redirect(downloadUrl);
  }

  @Post('refund/:orderId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async createRefund(
    @Param('orderId') orderId: string,
    @Body() dto: CreateRefundDto,
  ) {
    return this.paymentsService.createRefund(orderId, dto);
  }
}