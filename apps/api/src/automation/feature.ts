import { defineFeature } from '../core/define.js';
import { AutomationController } from './automation.controller.js';
import { AutomationService } from './automation.service.js';

export default defineFeature({
  id: 'automation',
  controllers: [AutomationController],
  providers: [AutomationService],
});
