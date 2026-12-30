import { Link } from 'react-router-dom';

export function Home() {
  return (
    <section>
      <h1>Pizza from the oven round the corner</h1>
      <p>Order in a minute, eat in thirty.</p>
      <Link to="/menu" className="main">See the menu</Link>
    </section>
  );
}
