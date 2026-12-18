import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { IS_SAAS_ENABLED, useTenantContext } from '../lib/tenantContext';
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
  const { isAuthenticated, user, authReady } = useAuthStore();
  const location = useLocation();
  const tenantCtx = useTenantContext();

  if (!authReady && (!isAuthenticated || !user)) {
    return (
      <div className="flex items-center justify-center h-screen w-full bg-gray-50">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-gray-500 font-medium">Restoring session...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return <Navigate to="/login" state={{ from: `${location.pathname}${location.search}` }} replace />;
  }

  // Enforce password change before accessing any protected routes
  if (user.requiresPasswordChange) {
    return <Navigate to="/change-password" replace />;
  }

  const isSuperAdmin = user.isSuperAdmin === true || tenantCtx?.isSuperAdmin === true;
  const isStandaloneSuperAdmin = IS_SAAS_ENABLED && isSuperAdmin && !tenantCtx?.tenantId;

  if (requireSuperAdmin && !isSuperAdmin) {
    return <Navigate to="/" replace />;
  }

  // Standalone Super Admin only has access to /admin system management (never shop routes)
  if (isStandaloneSuperAdmin && location.pathname !== '/admin' && !location.pathname.startsWith('/admin/')) {
    return <Navigate to="/admin" replace />;
  }

  const isBillingRoute = location.pathname === '/billing';
  if (IS_SAAS_ENABLED && !allowWhenSuspended && !isSuperAdmin && !isBillingRoute) {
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
