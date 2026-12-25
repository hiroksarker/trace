import { defineFeature } from '../core/define.js';
import { IssueTypesController } from './issue-types.controller.js';
import { IssueTypesService } from './issue-types.service.js';

export default defineFeature({
  id: 'issue-types',
  controllers: [IssueTypesController],
  providers: [IssueTypesService],
});
