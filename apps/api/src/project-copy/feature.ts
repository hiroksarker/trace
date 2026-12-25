import { defineFeature } from '../core/define.js';
import { ReceiveController } from './receive.controller.js';
import { ReceiveService } from './receive.service.js';
import { SendController } from './send.controller.js';
import { SendService } from './send.service.js';

export default defineFeature({
  id: 'project-copy',
  controllers: [SendController, ReceiveController],
  providers: [SendService, ReceiveService],
});
