import { defineFeature } from '../core/define.js';
import { AiQualityController } from './ai-quality.controller.js';
import { AiQualityService } from './ai-quality.service.js';

export default defineFeature({
  id: 'ai-quality',
  controllers: [AiQualityController],
  providers: [AiQualityService],
  optional: {
    name: 'AI quality',
    about: 'Evaluations of your own AI features and the gate they must pass, with what Trace’s AI used.',
    paid: true,
  },
});
