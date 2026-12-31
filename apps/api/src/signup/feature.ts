import { defineFeature } from '../core/define.js';
import { SignupController } from './signup.controller.js';
import { SignupService } from './signup.service.js';

export default defineFeature({
  id: 'signup',
  controllers: [SignupController],
  providers: [SignupService],
});
