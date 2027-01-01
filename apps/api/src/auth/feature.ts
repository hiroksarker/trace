import { defineFeature } from '../core/define.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { LoginThrottle } from './login-throttle.js';
import { MfaService } from './mfa.service.js';
import { ShareController } from './share.controller.js';
import { SsoController } from './sso.controller.js';
import { SsoService } from './sso.service.js';

export default defineFeature({
  id: 'auth',
  controllers: [AuthController, SsoController, ShareController],
  providers: [AuthService, SsoService, MfaService, LoginThrottle],
});
