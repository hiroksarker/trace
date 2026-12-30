import { useState } from 'react';
import { Button } from '../components/Button';
import { Field } from '../components/Field';

export function Checkout() {
  const [name, setName] = useState('');
  const [street, setStreet] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function order(e) {
    e.preventDefault();
    if (!name.trim()) return setError('Tell us who the pizza is for');
    if (street.trim().length < 5) return setError('We need a full address');
    if (!/^\+?[0-9 ]{7,}$/.test(phone)) return setError('That is not a phone number');
    setError('');
    setBusy(true);
    try {
      await new Promise((done) => setTimeout(done, 200));
      setSent(true);
    } catch {
      setError('The oven is off. Try again in a minute');
    } finally {
      setBusy(false);
    }
  }

  if (sent) return <section><h1>Order placed</h1><p>It is in the oven.</p></section>;
  return (
    <section>
      <h1>Where should it go?</h1>
      <form onSubmit={order} noValidate>
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <Field label="Street and number" value={street} onChange={(e) => setStreet(e.target.value)} />
        <Field label="Phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Place order'}</Button>
      </form>
    </section>
  );
}
