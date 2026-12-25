import { defineFeature } from '../core/define.js';
import { TriageController } from './triage.controller.js';
import { TriageService } from './triage.service.js';

export default defineFeature({
  id: 'triage',
  controllers: [TriageController],
  providers: [TriageService],
});
