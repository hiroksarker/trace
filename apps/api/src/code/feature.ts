import { defineFeature } from '../core/define.js';
import { CodeController } from './code.controller.js';
import { CodeService } from './code.service.js';

export default defineFeature({
  id: 'code',
  controllers: [CodeController],
  providers: [CodeService],
});
