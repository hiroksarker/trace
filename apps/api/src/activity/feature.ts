import { defineFeature } from '../core/define.js';
import { ActivityController } from './activity.controller.js';
import { ActivityService } from './activity.service.js';

export default defineFeature({
  id: 'activity',
  controllers: [ActivityController],
  providers: [ActivityService],
});
