import { Navigate, Outlet } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { IS_SAAS_ENABLED, getTenantContext } from '../lib/tenantContext';
import {
  getSubscriptionBannerState,
  hasFeature,
  type BooleanFeatureKey,
} from '../lib/entitlements';

interface ProtectedRouteProps {
  allowedRoles?: Array<'ADMIN' | 'CASHIER' | 'MANAGER'>;
  requireSuperAdmin?: boolean;
  allowWhenSuspended?: boolean;
  requiredFeature?: BooleanFeatureKey;
}

export default function ProtectedRoute({
  allowedRoles,
  requireSuperAdmin,
  allowWhenSuspended,
  requiredFeature,
}: ProtectedRouteProps) {
  const { isAuthenticated, user } = useAuthStore();

  if (!isAuthenticated || !user) {
    return <Navigate to="/login" replace />;
  }

  // Enforce password change before accessing any protected routes
  if (user.requiresPasswordChange) {
    return <Navigate to="/change-password" replace />;
  }

  const tenantCtx = getTenantContext();
  const isSuperAdmin = user.isSuperAdmin === true || tenantCtx?.isSuperAdmin === true;

  if (requireSuperAdmin && !isSuperAdmin) {
    return <Navigate to="/" replace />;
  }

  if (IS_SAAS_ENABLED && !allowWhenSuspended && !isSuperAdmin) {
    const sub = getSubscriptionBannerState();
    if (sub.isBlocked) {
      return <Navigate to="/billing" replace />;
    }
  }

  if (requiredFeature && !hasFeature(requiredFeature)) {
    return <Navigate to={user.role === 'ADMIN' ? '/billing' : '/'} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    // If they don't have access to this specific route, send them to POS (which both have access to)
    return <Navigate to="/pos" replace />;
  }

  return <Outlet />;
}
