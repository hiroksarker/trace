import { defineFeature } from '../core/define.js';
import { ExploreService } from './explore.service.js';
import { SuitesService } from './suites.service.js';
import { TestAutomationController } from './test-automation.controller.js';

export default defineFeature({
  id: 'test-automation',
  controllers: [TestAutomationController],
  providers: [SuitesService, ExploreService],
  optional: {
    name: 'Test automation',
    about: 'Suites of browser and API tests that run on a schedule, tests drafted by exploring an app, and steps that find a renamed button again.',
  },
});
