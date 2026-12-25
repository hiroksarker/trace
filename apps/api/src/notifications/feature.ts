import { defineFeature } from '../core/define.js';
import { NotificationsController, NotificationsService } from './notifications.controller.js';

export default defineFeature({
  id: 'notifications',
  controllers: [NotificationsController],
  providers: [NotificationsService],
});
