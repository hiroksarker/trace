import { Navigate } from 'react-router-dom';
import { useShop } from '../lib/shop';

export function RequireAccount({ children }) {
  const { user } = useShop();
  if (!user) return <Navigate to="/login" replace />;
  return children;
}
