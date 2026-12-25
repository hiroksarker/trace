import { defineFeature } from '../core/define.js';
import { RoadmapController } from './roadmap.controller.js';
import { RoadmapService } from './roadmap.service.js';

export default defineFeature({
  id: 'roadmap',
  controllers: [RoadmapController],
  providers: [RoadmapService],
});
