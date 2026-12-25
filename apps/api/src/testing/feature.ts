import { defineFeature } from '../core/define.js';
import { TestingController } from './testing.controller.js';
import { TestingService } from './testing.service.js';

export default defineFeature({
  id: 'testing',
  controllers: [TestingController],
  providers: [TestingService],
});
