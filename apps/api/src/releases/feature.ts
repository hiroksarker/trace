import { defineFeature } from '../core/define.js';
import { ReleasePageController } from './release-page.controller.js';
import { ReleasePageService } from './release-page.service.js';
import { ReleasesController, ReleasesService } from './releases.controller.js';

export default defineFeature({
  id: 'releases',
  controllers: [ReleasesController, ReleasePageController],
  providers: [ReleasesService, ReleasePageService],
});
