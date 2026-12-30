import { useState } from 'react';
import { Button } from '../components/Button';

export function Contact() {
  const [sent, setSent] = useState(false);
  return (
    <section>
      <h1>Say something</h1>
      <form onSubmit={(e) => (e.preventDefault(), setSent(true))}>
        <label>Your email<input type="email" name="email" required /></label>
        <label>Message<textarea name="message" required /></label>
        <Button type="submit">Send</Button>
      </form>
      {sent && <p role="status">Thank you. We write back today.</p>}
    </section>
  );
}
