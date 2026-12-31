import { defineFeature } from '../core/define.js';
import { CodePlanController } from './code-plan.controller.js';
import { CodePlanService } from './code-plan.service.js';
import { CodeTestsController } from './code-tests.controller.js';
import { CodeTestsService } from './code-tests.service.js';
import { ExploreService } from './explore.service.js';
import { SuitesService } from './suites.service.js';
import { TestAutomationController } from './test-automation.controller.js';

export default defineFeature({
  id: 'test-automation',
  controllers: [TestAutomationController, CodeTestsController, CodePlanController],
  providers: [SuitesService, ExploreService, CodeTestsService, CodePlanService],
  optional: {
    name: 'Test automation',
    about: 'Suites of browser and API tests that run on a schedule, tests from your own code, a test plan made from the code, tests drafted by exploring an app, and steps that find a renamed button again.',
    paid: true,
  },
});
