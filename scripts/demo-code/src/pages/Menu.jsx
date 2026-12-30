import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../components/Button';
import { MENU, money } from '../lib/menu';
import { useShop } from '../lib/shop';

export function Menu() {
  const { add } = useShop();
  const [find, setFind] = useState('');
  const [added, setAdded] = useState('');
  const shown = MENU.filter((p) => p.name.toLowerCase().includes(find.toLowerCase()));
  const take = (pizza) => {
    add(pizza);
    setAdded(`${pizza.name} is in your cart`);
  };
  return (
    <section>
      <h1>Menu</h1>
      <input type="search" aria-label="Find a pizza" value={find} onChange={(e) => setFind(e.target.value)} />
      {added && <p role="status">{added}</p>}
      <ul className="cards">
        {shown.map((p) => (
          <li key={p.id}>
            <Link to={`/menu/${p.id}`}>{p.name}</Link>
            <span>{p.about}</span>
            <b>{money(p.price)}</b>
            <Button onClick={() => take(p)}>Add {p.name}</Button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p>No pizza by that name</p>}
    </section>
  );
}
