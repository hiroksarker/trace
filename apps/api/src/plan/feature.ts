import { defineFeature } from '../core/define.js';
import { PlanDraftsService } from './drafts.service.js';
import { PlanController } from './plan.controller.js';
import { PlanService } from './plan.service.js';

export default defineFeature({
  id: 'plan',
  controllers: [PlanController],
  providers: [PlanService, PlanDraftsService],
  optional: {
    name: 'Project plan',
    about: 'The project plan, its registers and the budget.',
    paid: true,
  },
});
