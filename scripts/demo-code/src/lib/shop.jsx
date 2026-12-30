import { createContext, useContext, useState } from 'react';

const Shop = createContext(null);

export function ShopProvider({ children }) {
  const [cart, setCart] = useState([]);
  const [user, setUser] = useState(null);
  const add = (pizza, quantity = 1) => setCart((c) => [...c, { ...pizza, quantity }]);
  const remove = (id) => setCart((c) => c.filter((p) => p.id !== id));
  const change = (id, quantity) => setCart((c) => c.map((p) => (p.id === id ? { ...p, quantity } : p)));
  return <Shop.Provider value={{ cart, add, remove, change, empty: () => setCart([]), user, setUser }}>{children}</Shop.Provider>;
}

export const useShop = () => useContext(Shop);
