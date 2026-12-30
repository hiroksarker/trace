import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { MENU, money } from '../lib/menu';
import { useShop } from '../lib/shop';

export function Pizza() {
  const { id } = useParams();
  const { add } = useShop();
  const navigate = useNavigate();
  const [quantity, setQuantity] = useState('1');
  const [error, setError] = useState('');
  const pizza = MENU.find((p) => String(p.id) === id);
  if (!pizza) return <h1>We don’t bake that one</h1>;
  const save = () => {
    if (Number(quantity) < 1) return setError('Take at least one');
    if (Number(quantity) > 20) return setError('Call us for more than 20');
    add(pizza, Number(quantity));
    navigate('/cart');
  };
  return (
    <section>
      <h1>{pizza.name}</h1>
      <p>{pizza.about}, {money(pizza.price)}</p>
      <Field label="Quantity" type="number" value={quantity} error={error} onChange={(e) => setQuantity(e.target.value)} />
      <Button onClick={save}>Add to cart</Button>
    </section>
  );
}
