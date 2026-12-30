import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { useShop } from '../lib/shop';

export function SignIn() {
  const { setUser } = useShop();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const enter = (e) => {
    e.preventDefault();
    if (!email.includes('@')) return setError('Write your whole email address');
    if (password !== 'pizza123') return setError('That password is wrong');
    setUser({ email });
    navigate('/account');
  };
  return (
    <section>
      <h1>Welcome back</h1>
      <form onSubmit={enter} noValidate>
        <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p role="alert">{error}</p>}
        <Button type="submit">Sign in</Button>
      </form>
    </section>
  );
}
