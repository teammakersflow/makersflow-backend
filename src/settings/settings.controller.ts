import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { SettingsService } from './settings.service';
import { CreateSettingDto } from './dto/create-setting.dto';
import { UpdateSettingDto } from './dto/update-setting.dto';
import { ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UpdateMySettingsDto } from './dto/update-my-settings.dto';

const parseKeys = (keys?: string) =>
  keys
    ? keys
        .split(',')
        .map((key) => key.trim())
        .filter(Boolean)
    : undefined;

// Guards are set per route (not on the class) so the public routes below
// really are public. Every other route is admin-only, as before.
@Controller('settings')
@ApiBearerAuth()
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  // Admin only: every setting
  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findAll(@Query('keys') keys?: string) {
    return this.settingsService.findAll(parseKeys(keys));
  }

  // Admin only
  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  upsert(@Body() createSettingDto: CreateSettingDto) {
    return this.settingsService.upsert(createSettingDto);
  }

  // Admin only
  @Post('upsert')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  upsertExplicit(@Body() createSettingDto: CreateSettingDto) {
    return this.settingsService.upsert(createSettingDto);
  }

  // Public: shipping fees and invoice seller details only (PUBLIC_SETTING_KEYS)
  @Get('public')
  findPublic(@Query('keys') keys?: string) {
    return this.settingsService.findPublic(parseKeys(keys));
  }

  // Public: one key from PUBLIC_SETTING_KEYS
  @Get('public/:key')
  findOnePublic(@Param('key') key: string) {
    return this.settingsService.findOnePublic(key);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('student', 'admin')
  getMySettings(@CurrentUser() currentUser: { id: string }) {
    return this.settingsService.getMySettings(currentUser.id);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('student', 'admin')
  updateMySettings(
    @CurrentUser() currentUser: { id: string },
    @Body() updateMySettingsDto: UpdateMySettingsDto,
  ) {
    return this.settingsService.updateMySettings(
      currentUser.id,
      updateMySettingsDto,
    );
  }

  // Admin only: any one setting
  @Get(':key')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findOne(@Param('key') key: string) {
    return this.settingsService.findOne(key);
  }

  // Admin only
  @Patch(':key')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  update(
    @Param('key') key: string,
    @Body() updateSettingDto: UpdateSettingDto,
  ) {
    return this.settingsService.update(key, updateSettingDto);
  }

  // Admin only
  @Delete(':key')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  remove(@Param('key') key: string) {
    return this.settingsService.remove(key);
  }
}
