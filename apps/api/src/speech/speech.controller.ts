import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { SpeechService } from './speech.service.js';

/** Voice typing. The browser turns speech into text by itself; this only hands it the files it needs. */
@Controller('speech')
export class SpeechController {
  constructor(private readonly speech: SpeechService) {}

  /** The languages people can speak, and the files the browser needs for each. */
  @Get()
  languages() {
    return this.speech.languages();
  }

  /** One of those files. The first time anyone asks for it, Trace downloads and checks it. */
  @Get('files/:name')
  async file(@Param('name') name: string, @Res({ passthrough: true }) res: { set(h: Record<string, string>): void }) {
    const { path, bytes } = await this.speech.file(name);
    // Already compressed, and unpacked by the page, so nothing on the way should treat it as a compressed answer.
    res.set({ 'content-type': 'application/octet-stream', 'content-length': String(bytes), 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
    return new StreamableFile(createReadStream(path));
  }
}
