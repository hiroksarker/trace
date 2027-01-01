import { defineFeature } from '../core/define.js';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { ProjectFacts } from './project-facts.js';
import { TestDesignService } from './design.service.js';
import { AiUsageService } from './usage.service.js';

export default defineFeature({
  id: 'ai',
  controllers: [AiController],
  providers: [AiService, AiUsageService, TestDesignService, ProjectFacts],
});
