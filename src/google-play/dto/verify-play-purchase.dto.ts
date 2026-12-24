import { IsOptional, IsString, Length, Matches } from 'class-validator';

/** What the app sends after Google Play says a course was bought. */
export class VerifyPlayPurchaseDto {
  /** The Google Play product ID, e.g. course_arduino_advanced. */
  @IsString()
  @Length(1, 150)
  @Matches(/^[a-z0-9][a-z0-9._]*$/, { message: 'Invalid product ID' })
  productId!: string;

  /** The purchase token Google Play gave the app. */
  @IsString()
  @Length(10, 4096)
  purchaseToken!: string;

  /** The price the app showed, in micros (from Google). Admin display only. */
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,15}$/, { message: 'Invalid price' })
  priceAmountMicros?: string;

  /** ISO currency of that price, e.g. INR. Admin display only. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'Invalid currency' })
  currency?: string;
}
