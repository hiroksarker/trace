import { defineFeature } from '../core/define.js';
import { DashboardsController } from './dashboards.controller.js';
import { DashboardsService } from './dashboards.service.js';

export default defineFeature({
  id: 'dashboards',
  controllers: [DashboardsController],
  providers: [DashboardsService],
});
