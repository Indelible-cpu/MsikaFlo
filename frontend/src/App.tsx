import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/Layout'
import ProtectedRoute from './components/ProtectedRoute'
import { useSettingsStore } from './store/settingsStore'
import { useAuthStore } from './store/authStore'
import { IS_SAAS_ENABLED } from './lib/tenantContext'

// Route-level code splitting — each page is only loaded when visited
const Dashboard = lazy(() => import('./pages/Dashboard'));
const POS = lazy(() => import('./pages/POS'));
const Sales = lazy(() => import('./pages/Sales'));
const CreditManagement = lazy(() => import('./pages/CreditManagement'));
const Employees = lazy(() => import('./pages/Employees'));
const EmployeeProfile = lazy(() => import('./pages/EmployeeProfile'));
const EmployeeHistory = lazy(() => import('./pages/EmployeeHistory'));
const EmployeePayslip = lazy(() => import('./pages/EmployeePayslip'));
const Inventory = lazy(() => import('./pages/Inventory'));
const Expenses = lazy(() => import('./pages/Expenses'));
const Reports = lazy(() => import('./pages/Reports'));
const Login = lazy(() => import('./pages/Login'));
const Settings = lazy(() => import('./pages/Settings'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const ProductFinder = lazy(() => import('./pages/ProductFinder'));
const ChangePassword = lazy(() => import('./pages/ChangePassword'));
const NotFound = lazy(() => import('./pages/NotFound'));
const Order = lazy(() => import('./pages/Order'));
const Branches = lazy(() => import('./pages/Branches'));
const MraTaxTracker = lazy(() => import('./pages/MraTaxTracker'));
const Storefront = lazy(() => import('./pages/Storefront'));
const OnlineOrders = lazy(() => import('./pages/OnlineOrders'));
const Landing = lazy(() => import('./pages/Landing'));
const Register = lazy(() => import('./pages/Register'));
const Billing = lazy(() => import('./pages/Billing'));
const SuperAdminDashboard = lazy(() => import('./pages/admin/SuperAdminDashboard'));

const RootEntry = () => {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authReady = useAuthStore((s) => s.authReady);
  if (IS_SAAS_ENABLED && !isAuthenticated) {
    if (!authReady) {
      return <PageLoader />;
    }
    return <Landing />;
  }
  return <ProtectedRoute />;
};

const IndexDispatcher = () => {
  const user = useAuthStore((s) => s.user);
  if (IS_SAAS_ENABLED && user?.isSuperAdmin && !user?.tenantId) {
    return <Navigate to="/admin" replace />;
  }
  return <Dashboard />;
};

const StationeryServicesRedirect = () => {
  const stationeryEnabled = useSettingsStore((s) => s.stationeryServicesEnabled !== false);
  return <Navigate to={stationeryEnabled ? '/inventory?tab=stationery' : '/inventory'} replace />;
};

const PageLoader = () => (
  <div className="flex items-center justify-center h-screen w-full bg-gray-50">
    <div className="flex flex-col items-center gap-3">
      <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
      <span className="text-sm text-gray-500 font-medium">Loading...</span>
    </div>
  </div>
);

function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/welcome" element={<Landing />} />
          <Route path="/register" element={<Register />} />
          <Route path="/login" element={<Login />} />
          <Route path="/change-password" element={<ChangePassword />} />
          <Route path="/terms" element={<TermsOfService />} />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          {/* Public Customer Storefront (WhatsApp Commerce) */}
          <Route path="/s/:slug" element={<Storefront />} />
          <Route path="/store" element={<Storefront />} />
          <Route path="/shop" element={<Storefront />} />
          
          <Route path="/" element={<RootEntry />}>
            <Route element={<Layout />}>
              {/* Billing stays reachable when subscription is suspended */}
              <Route element={<ProtectedRoute allowWhenSuspended />}>
                <Route path="billing" element={<Billing />} />
              </Route>

              {/* Indelible Technologies Super Admin Console */}
              <Route element={<ProtectedRoute requireSuperAdmin allowWhenSuspended />}>
                <Route path="admin" element={<SuperAdminDashboard />} />
              </Route>

              {/* Admin only routes */}
              <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
                <Route path="inventory" element={<Inventory />} />
                <Route element={<ProtectedRoute allowedRoles={['ADMIN']} requiredFeature="creditsEnabled" />}>
                  <Route path="credits" element={<CreditManagement />} />
                </Route>
                <Route path="employees" element={<Employees />} />
                <Route path="employees/:id" element={<EmployeeProfile />} />
                <Route path="employees/:id/history" element={<EmployeeHistory />} />
                <Route path="employees/:id/payslip" element={<EmployeePayslip />} />
                <Route path="stationery-services" element={<StationeryServicesRedirect />} />
                <Route path="reports" element={<Reports />} />
                <Route path="mra-tax" element={<MraTaxTracker />} />
                <Route path="branches" element={<Branches />} />
              </Route>

              {/* Shared routes (Admin + Cashier) */}
              <Route index element={<IndexDispatcher />} />
              <Route path="pos" element={<POS />} />
              <Route element={<ProtectedRoute requiredFeature="storefrontEnabled" />}>
                <Route path="online-orders" element={<OnlineOrders />} />
              </Route>
              <Route path="sales" element={<Sales />} />
              <Route path="expenses" element={<Expenses />} />
              <Route path="order" element={<Order />} />
              <Route path="settings" element={<Settings />} />
              <Route path="product-finder" element={<ProductFinder />} />
              
              {/* Catch-all 404 Route */}
              <Route path="*" element={<NotFound />} />
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

export default App
