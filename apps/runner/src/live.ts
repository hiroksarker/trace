/** The time between two pictures sent, in ms. */
const PACE = 600;

/**
 * Shows a test's screen to people while it runs: the newest picture, one at a time. A slow connection gets fewer
 * pictures, and the test never waits for one.
 */
export class Live {
  private next: string | null = null;
  private busy = false;
  private failed = 0;
  private over = false;
  constructor(private readonly send: (jpeg: Buffer) => Promise<unknown>, private readonly pace = PACE) {}

  show = (jpeg: string) => {
    if (this.over) return;
    this.next = jpeg;
    if (!this.busy) void this.work();
  };

  /** Nothing is sent after this. */
  end() {
    this.over = true;
    this.next = null;
  }

  private async work() {
    this.busy = true;
    // An older Trace doesn't take them.
    while (this.next && this.failed < 3) {
      const jpeg = this.next;
      this.next = null;
      await this.send(Buffer.from(jpeg, 'base64')).then(() => (this.failed = 0), () => this.failed++);
      await new Promise((r) => setTimeout(r, this.pace));
    }
    this.busy = false;
  }
}
