import { defineFeature } from '../core/define.js';
import { SpeechController } from './speech.controller.js';
import { SpeechService } from './speech.service.js';

export default defineFeature({
  id: 'speech',
  controllers: [SpeechController],
  providers: [SpeechService],
  optional: {
    name: 'Voice typing',
    about: 'A microphone on text boxes: speak, and Trace writes it down. The voice never leaves the person’s device. Trace downloads about 35 MB from GitHub once for each language.',
    startsOff: true,
  },
});
