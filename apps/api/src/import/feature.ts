import { defineFeature } from '../core/define.js';
import { ImportController } from './import.controller.js';
import { ImportService } from './import.service.js';
import { JiraController } from './jira.controller.js';
import { JiraService } from './jira.service.js';
import { TestRailController } from './testrail.controller.js';
import { TestRailService } from './testrail.service.js';

export default defineFeature({
  id: 'import',
  controllers: [ImportController, JiraController, TestRailController],
  providers: [ImportService, JiraService, TestRailService],
});
