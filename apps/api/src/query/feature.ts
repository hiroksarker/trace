import { defineFeature } from '../core/define.js';
import { DashboardService } from './dashboard.service.js';
import { QueryController } from './query.controller.js';
import { SearchService } from './search.service.js';

export default defineFeature({
  id: 'query',
  controllers: [QueryController],
  providers: [SearchService, DashboardService],
});
