import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../components/Button';
import { money } from '../lib/menu';
import { useShop } from '../lib/shop';

export function Cart() {
  const { cart, empty } = useShop();
  const [asking, setAsking] = useState(false);
  if (cart.length === 0) return <section><h1>Your cart is empty</h1><Link to="/menu">Back to the menu</Link></section>;
  const total = cart.reduce((sum, p) => sum + p.price * p.quantity, 0);
  return (
    <section>
      <h1>Your cart</h1>
      <ul>{cart.map((p, i) => <li key={i}>{p.quantity} × {p.name} <b>{money(p.price * p.quantity)}</b></li>)}</ul>
      <p>Total <b>{money(total)}</b></p>
      <Link to="/checkout" className="main">Check out</Link>
      <Button kind="plain" onClick={() => setAsking(true)}>Empty the cart</Button>
      {asking && (
        <div role="dialog" className="ask">
          <h2>Take everything out?</h2>
          <Button onClick={() => setAsking(false)}>Keep my pizzas</Button>
          <Button kind="plain" onClick={() => empty()}>Yes, empty it</Button>
        </div>
      )}
    </section>
  );
}
