import { defineFeature } from '../core/define.js';
import { AppsController } from './apps.controller.js';
import { AppsService } from './apps.service.js';

export default defineFeature({
  id: 'apps',
  controllers: [AppsController],
  providers: [AppsService],
});
