import { defineFeature } from '../core/define.js';
import { GithubController, GithubService } from './github.controller.js';
import { LinkerService } from './linker.service.js';
import { ReposController } from './repos.controller.js';
import { ReposService } from './repos.service.js';

export default defineFeature({
  id: 'github',
  controllers: [GithubController, ReposController],
  providers: [GithubService, ReposService, LinkerService],
});
