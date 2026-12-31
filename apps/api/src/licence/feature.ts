import { defineFeature } from '../core/define.js';
import { LicenceController } from './licence.controller.js';
import { LicenceService } from './licence.service.js';

export default defineFeature({
  id: 'licence',
  controllers: [LicenceController],
  providers: [LicenceService],
});
