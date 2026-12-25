import { defineFeature } from '../core/define.js';
import { ProjectsController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';
import { ScrumService } from './scrum.service.js';
import { SprintsService } from './sprints.service.js';

export default defineFeature({
  id: 'projects',
  controllers: [ProjectsController],
  providers: [ProjectsService, SprintsService, ScrumService],
});
