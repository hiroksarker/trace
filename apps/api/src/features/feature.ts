import { defineFeature } from '../core/define.js';
import { FeaturesController } from './features.controller.js';
import { FeaturesService } from './features.service.js';

export default defineFeature({
  id: 'features',
  controllers: [FeaturesController],
  providers: [FeaturesService],
});
