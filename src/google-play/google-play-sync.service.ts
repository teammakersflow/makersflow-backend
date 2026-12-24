import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';

import { GooglePlayConfig } from './google-play.config';
import { GooglePlayPurchasesService } from './google-play-purchases.service';

const EVERY_6_HOURS = 6 * 60 * 60 * 1000;
const FIRST_RUN_AFTER = 5 * 60 * 1000;

/**
 * Runs GooglePlayPurchasesService.syncVoided every 6 hours (first run 5
 * minutes after start). Only when Google Play billing is configured, and never
 * under tests. Safe to run on more than one server: every step is idempotent.
 */
@Injectable()
export class GooglePlaySyncService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(GooglePlaySyncService.name);
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly config: GooglePlayConfig,
    private readonly purchases: GooglePlayPurchasesService,
  ) {}

  onApplicationBootstrap() {
    if (
      !this.config.isConfigured ||
      process.env.NODE_ENV === 'test' ||
      process.env.JEST_WORKER_ID
    ) {
      return;
    }
    const first = setTimeout(() => void this.run(), FIRST_RUN_AFTER);
    const every = setInterval(() => void this.run(), EVERY_6_HOURS);
    first.unref();
    every.unref();
    this.timers.push(first, every);
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  async run() {
    try {
      const result = await this.purchases.syncVoided();
      if (result.revoked || result.acknowledged) {
        this.logger.log(
          `Google Play sync: ${result.revoked} refunded purchase(s) locked, ${result.acknowledged} delivery confirmation(s) re-sent`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Google Play sync failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
