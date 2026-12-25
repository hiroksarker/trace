import { defineFeature } from '../core/define.js';
import { ComponentsController } from './components.controller.js';
import { ComponentsService } from './components.service.js';

export default defineFeature({
  id: 'components',
  controllers: [ComponentsController],
  providers: [ComponentsService],
});
