import { defineFeature } from '../core/define.js';
import { AccessController } from './access.controller.js';
import { AccessService } from './access.service.js';
import { GroupsController } from './groups.controller.js';
import { GroupsService } from './groups.service.js';

export default defineFeature({
  id: 'access',
  controllers: [AccessController, GroupsController],
  providers: [AccessService, GroupsService],
});
