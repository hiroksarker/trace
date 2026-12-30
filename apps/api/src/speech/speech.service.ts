import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { fileNamed, MODELS, VAD } from './catalog.js';
import { SpeechFiles } from './files.js';

@Injectable()
export class SpeechService {
  private readonly log = new Logger('Speech');
  private readonly files = new SpeechFiles();

  languages() {
    const vad = { name: VAD.name, bytes: VAD.bytes, sha256: VAD.sha256 };
    return {
      vad,
      languages: MODELS.flatMap(({ name, bytes, sha256, languages }) =>
        Object.entries(languages).map(([id, code]) => ({ id, code, model: { name, bytes, sha256 } }))),
    };
  }

  async file(name: string): Promise<{ path: string; bytes: number }> {
    const file = fileNamed(name);
    if (!file) throw new NotFoundException('There is no speech file with that name.');
    try {
      return { path: await this.files.get(file), bytes: file.bytes };
    } catch (e) {
      this.log.warn(`${name}: ${(e as Error).message}`);
      throw new ServiceUnavailableException('Trace couldn’t download the voice files for this language. Try again in a minute. If this server has no internet, an admin can put the files on it: see “Voice typing” in the configuration guide.');
    }
  }
}
