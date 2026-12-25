import { defineFeature } from '../core/define.js';
import { CreateFormService } from './create-form.service.js';
import { WorkRulesController } from './work-rules.controller.js';
import { WorkRulesService } from './work-rules.service.js';

export default defineFeature({
  id: 'work-rules',
  controllers: [WorkRulesController],
  providers: [WorkRulesService, CreateFormService],
});
