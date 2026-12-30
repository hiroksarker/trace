import { useState } from 'react';
import { Button } from '../components/Button';
import { useShop } from '../lib/shop';

const HELLO = { en: 'Your account', es: 'Tu cuenta' };

export function Account() {
  const { user, setUser } = useShop();
  const [language, setLanguage] = useState('en');
  return (
    <section>
      <h1>{HELLO[language]}</h1>
      <p>{user.email}</p>
      <Button kind="plain" onClick={() => setLanguage('es')}>Español</Button>
      <Button kind="plain" onClick={() => setUser(null)}>Sign out</Button>
    </section>
  );
}
