import { defineFeature } from '../core/define.js';
import { WorkItemsController } from './work-items.controller.js';
import { WorkItemsService } from './work-items.service.js';

export default defineFeature({
  id: 'work-items',
  controllers: [WorkItemsController],
  providers: [WorkItemsService],
});
