import { defineFeature } from '../core/define.js';
import { HomeController } from './home.controller.js';
import { HomeService } from './home.service.js';

export default defineFeature({
  id: 'home',
  controllers: [HomeController],
  providers: [HomeService],
});
