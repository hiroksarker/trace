import { defineFeature } from '../core/define.js';
import { SprintReportsController } from './sprint-reports.controller.js';
import { SprintReportsService } from './sprint-reports.service.js';

export default defineFeature({
  id: 'sprint-reports',
  controllers: [SprintReportsController],
  providers: [SprintReportsService],
  optional: {
    name: 'Sprint reports',
    about: 'Each team’s sprint report. Reports are still kept when a sprint closes, so none is missing if you turn this on again.',
    paid: true,
  },
});
