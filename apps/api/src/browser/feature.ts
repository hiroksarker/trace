import { defineFeature } from '../core/define.js';
import { BrowserController } from './browser.controller.js';
import { BrowserService } from './browser.service.js';
import { FailuresService } from './failures.service.js';
import { RerunService } from './rerun.service.js';
import { RunMapService } from './run-map.service.js';
import { PicturesService } from './pictures.service.js';

export default defineFeature({
  id: 'browser',
  controllers: [BrowserController],
  providers: [BrowserService, PicturesService, FailuresService, RerunService, RunMapService],
});
