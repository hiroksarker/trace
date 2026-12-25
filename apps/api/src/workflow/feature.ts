import { defineFeature } from '../core/define.js';
import { WorkflowController } from './workflow.controller.js';
import { WorkflowService } from './workflow.service.js';

export default defineFeature({
  id: 'workflow',
  controllers: [WorkflowController],
  providers: [WorkflowService],
});
