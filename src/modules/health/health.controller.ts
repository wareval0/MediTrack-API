import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService, TypeOrmHealthIndicator } from '@nestjs/terminus';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
  ) {}

  @Public()
  @Get('live')
  @HealthCheck()
  liveness() {
    return this.health.check([async () => ({ app: { status: 'up' } })]);
  }

  @Public()
  @Get('ready')
  @HealthCheck()
  readiness() {
    return this.health.check([() => this.db.pingCheck('database', { timeout: 1500 })]);
  }

  @Public()
  @Get()
  @HealthCheck()
  legacy() {
    return this.health.check([
      async () => ({ app: { status: 'up' } }),
      () => this.db.pingCheck('database', { timeout: 1500 }),
    ]);
  }
}
