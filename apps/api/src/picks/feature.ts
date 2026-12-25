import { defineFeature } from '../core/define.js';
import { PicksController } from './picks.controller.js';
import { PicksService } from './picks.service.js';

export default defineFeature({
  id: 'picks',
  controllers: [PicksController],
  providers: [PicksService],
});
