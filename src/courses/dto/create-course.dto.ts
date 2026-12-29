import {
  IsString,
  IsOptional,
  IsNumber,
  IsBoolean,
  IsArray,
  IsUUID,
  Min,
  Length,
  Matches,
} from 'class-validator';

export class CreateCourseDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsUUID()
  instructor_id?: string;

  @IsOptional()
  @IsString()
  thumbnail_url?: string;

  @IsOptional()
  @IsString()
  slug?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  gst_rate?: number;

  @IsOptional()
  @IsString()
  hsn_code?: string;

  /**
   * Google Play product ID that sells this course in the app, e.g.
   * course_arduino_advanced. Must match the product created in Play Console.
   * null removes it (the course is then not sold in the app).
   */
  @IsOptional()
  @IsString()
  @Length(1, 150)
  @Matches(/^[a-z0-9][a-z0-9._]*$/, {
    message: 'play_product_id: lowercase letters, digits, dots and underscores only',
  })
  play_product_id?: string | null;

  @IsOptional()
  @IsBoolean()
  is_free?: boolean;

  @IsOptional()
  @IsString()
  level?: string;

  @IsOptional()
  @IsBoolean()
  is_published?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];
}