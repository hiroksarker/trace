import { defineFeature } from '../core/define.js';
import { BoardsController } from './boards.controller.js';
import { BoardsService } from './boards.service.js';

export default defineFeature({
  id: 'boards',
  controllers: [BoardsController],
  providers: [BoardsService],
});
