import { Module } from '@nestjs/common';

import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { GooglePlayClient } from './google-play.client';
import { GooglePlayConfig } from './google-play.config';
import { GooglePlayController } from './google-play.controller';
import { GooglePlayPurchasesService } from './google-play-purchases.service';
import { GooglePlaySyncService } from './google-play-sync.service';

/** Courses bought in the app through Google Play billing (see GooglePlayPurchasesService). */
@Module({
  imports: [EnrollmentsModule],
  controllers: [GooglePlayController],
  providers: [
    GooglePlayConfig,
    GooglePlayClient,
    GooglePlayPurchasesService,
    GooglePlaySyncService,
  ],
})
export class GooglePlayModule {}
