import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/Layout'
import ProtectedRoute from './components/ProtectedRoute'
import { useSettingsStore } from './store/settingsStore'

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
const Storefront = lazy(() => import('./pages/Storefront'));
const OnlineOrders = lazy(() => import('./pages/OnlineOrders'));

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
          <Route path="/login" element={<Login />} />
          <Route path="/change-password" element={<ChangePassword />} />
          <Route path="/terms" element={<TermsOfService />} />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          {/* Public Customer Storefront (WhatsApp Commerce) */}
          <Route path="/store" element={<Storefront />} />
          <Route path="/shop" element={<Storefront />} />
          
          <Route path="/" element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              {/* Admin only routes */}
              <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
                <Route path="inventory" element={<Inventory />} />
                <Route path="credits" element={<CreditManagement />} />
                <Route path="employees" element={<Employees />} />
                <Route path="employees/:id" element={<EmployeeProfile />} />
                <Route path="employees/:id/history" element={<EmployeeHistory />} />
                <Route path="employees/:id/payslip" element={<EmployeePayslip />} />
                <Route path="stationery-services" element={<StationeryServicesRedirect />} />
                <Route path="reports" element={<Reports />} />
                <Route path="branches" element={<Branches />} />
              </Route>

              {/* Shared routes (Admin + Cashier) */}
              <Route index element={<Dashboard />} />
              <Route path="pos" element={<POS />} />
              <Route path="online-orders" element={<OnlineOrders />} />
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
