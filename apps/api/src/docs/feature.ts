import { defineFeature } from '../core/define.js';
import { CollabService } from './collab.js';
import { ConfluenceController } from './confluence.controller.js';
import { ConfluenceSyncService } from './confluence.service.js';
import { DocsSearchController, DocsController } from './docs.controller.js';
import { DocsService } from './docs.service.js';
import { DocsHomeController } from './home.controller.js';
import { DocsHomeService } from './home.service.js';

export default defineFeature({
  id: 'docs',
  controllers: [DocsSearchController, ConfluenceController, DocsHomeController, DocsController],
  providers: [DocsService, CollabService, DocsHomeService, ConfluenceSyncService],
});
