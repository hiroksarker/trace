import { defineFeature } from '../core/define.js';
import { MindMapController } from './mind-map.controller.js';
import { MindMapService } from './mind-map.service.js';

export default defineFeature({
  id: 'mind-map',
  controllers: [MindMapController],
  providers: [MindMapService],
});
