import { defineFeature } from '../core/define.js';
import { RiskController } from './risk.controller.js';
import { RiskService } from './risk.service.js';

export default defineFeature({
  id: 'risk',
  controllers: [RiskController],
  providers: [RiskService],
});
