import { defineFeature } from '../core/define.js';
import { AuditController } from './audit.controller.js';

export default defineFeature({
  id: 'audit',
  controllers: [AuditController],
});
