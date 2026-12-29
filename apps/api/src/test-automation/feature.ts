import { defineFeature } from '../core/define.js';
import { CodeTestsController } from './code-tests.controller.js';
import { CodeTestsService } from './code-tests.service.js';
import { ExploreService } from './explore.service.js';
import { SuitesService } from './suites.service.js';
import { TestAutomationController } from './test-automation.controller.js';

export default defineFeature({
  id: 'test-automation',
  controllers: [TestAutomationController, CodeTestsController],
  providers: [SuitesService, ExploreService, CodeTestsService],
  optional: {
    name: 'Test automation',
    about: 'Suites of browser and API tests that run on a schedule, tests from your own code, tests drafted by exploring an app, and steps that find a renamed button again.',
  },
});
