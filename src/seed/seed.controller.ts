import { Controller, Post, Query, UseGuards } from '@nestjs/common';
import { AdminKeyGuard } from '../auth/admin-key.guard';
import { SeedService } from './seed.service';

@UseGuards(AdminKeyGuard)
@Controller('seed')
export class SeedController {
  constructor(private readonly seedService: SeedService) {}

  @Post()
  run(@Query('force') force?: string) {
    return this.seedService.run(force === 'true');
  }

  @Post('stats')
  randomizeStats() {
    return this.seedService.randomizeProductStats();
  }

  @Post('size-charts')
  seedSizeCharts() {
    return this.seedService.seedSizeCharts();
  }
}
