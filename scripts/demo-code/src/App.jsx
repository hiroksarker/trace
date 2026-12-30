import { Link, Outlet, Route, Routes } from 'react-router-dom';
import { RequireAccount } from './components/RequireAccount';
import { useShop } from './lib/shop';
import { Account } from './pages/Account';
import { Cart } from './pages/Cart';
import { Checkout } from './pages/Checkout';
import { Contact } from './pages/Contact';
import { Home } from './pages/Home';
import { Menu } from './pages/Menu';
import { Pizza } from './pages/Pizza';
import { SignIn } from './pages/SignIn';

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="menu" element={<Menu />} />
        <Route path="menu/:id" element={<Pizza />} />
        <Route path="cart" element={<Cart />} />
        <Route path="checkout" element={<Checkout />} />
        <Route path="contact" element={<Contact />} />
        <Route path="login" element={<SignIn />} />
        <Route path="account" element={<RequireAccount><Account /></RequireAccount>} />
      </Route>
    </Routes>
  );
}

function Layout() {
  const { cart } = useShop();
  return (
    <>
      <header>
        <Link to="/" className="logo">Slice</Link>
        <nav>
          <Link to="/menu">Menu</Link>
          <Link to="/contact">Contact</Link>
          <Link to="/account">Account</Link>
          <Link to="/cart">Cart{cart.length > 0 && <b> {cart.length}</b>}</Link>
        </nav>
      </header>
      <main><Outlet /></main>
    </>
  );
}
