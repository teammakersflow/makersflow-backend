import { IsOptional, IsString, Length, Matches } from 'class-validator';

/**
 * What the app sends after Google Play says a course was bought
 * (app: services/playBillingService.ts).
 */
export class VerifyPlayPurchaseDto {
  /** The Google Play product ID, e.g. course_arduino_advanced. */
  @IsString()
  @Length(1, 150)
  @Matches(/^[a-z0-9][a-z0-9._]*$/, { message: 'Invalid product ID' })
  product_id!: string;

  /** The purchase token Google Play gave the app. */
  @IsString()
  @Length(10, 4096)
  purchase_token!: string;

  /**
   * Google's order ID as the app saw it. Accepted but not trusted: the server
   * uses the order ID from Google's own answer.
   */
  @IsOptional()
  @IsString()
  @Length(0, 200)
  order_id?: string | null;

  /** The price the app showed, in micros (from Google). Admin display only. */
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,15}$/, { message: 'Invalid price' })
  price_amount_micros?: string;

  /** ISO currency of that price, e.g. INR. Admin display only. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'Invalid currency' })
  currency?: string;
}
