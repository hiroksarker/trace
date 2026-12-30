import { defineFeature } from '../core/define.js';
import { TestInsightsController } from './test-insights.controller.js';
import { TestInsightsService } from './test-insights.service.js';

export default defineFeature({
  id: 'test-insights',
  controllers: [TestInsightsController],
  providers: [TestInsightsService],
});
