import { lazy } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext.jsx'
import { useLanguage } from './context/LanguageContext.jsx'
import { useAdminFavicon } from './hooks/useAdminFavicon.js'
import Spinner from './components/ui/Spinner.jsx'
import PermissionGate from './components/PermissionGate.jsx'
import Login from './pages/Login.jsx'
import NotFound from './pages/NotFound.jsx'
import AdminLayout from './layouts/AdminLayout.jsx'

// Pages load on first visit, so the admin starts with a small bundle.
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'))
const Orders = lazy(() => import('./pages/Orders.jsx'))
const OrderDetails = lazy(() => import('./pages/OrderDetails.jsx'))
const Products = lazy(() => import('./pages/Products.jsx'))
const ProductForm = lazy(() => import('./pages/ProductForm.jsx'))
const Packages = lazy(() => import('./pages/Packages.jsx'))
const PackageForm = lazy(() => import('./pages/PackageForm.jsx'))
const Categories = lazy(() => import('./pages/Categories.jsx'))
const Finance = lazy(() => import('./pages/Finance.jsx'))
const Sadaqat = lazy(() => import('./pages/Sadaqat.jsx'))
const CreateOrder = lazy(() => import('./pages/CreateOrder.jsx'))
const Visitors = lazy(() => import('./pages/Visitors.jsx'))
const Customers = lazy(() => import('./pages/Customers.jsx'))
const Banners = lazy(() => import('./pages/Banners.jsx'))
const StoreSettings = lazy(() => import('./pages/StoreSettings.jsx'))
const ShippingSettings = lazy(() => import('./pages/ShippingSettings.jsx'))
const Settings = lazy(() => import('./pages/Settings.jsx'))
const AdminTeam = lazy(() => import('./pages/AdminTeam.jsx'))
const ActivityLog = lazy(() => import('./pages/ActivityLog.jsx'))
const SecuritySettings = lazy(() => import('./pages/SecuritySettings.jsx'))
const MarketingOverview = lazy(() => import('./pages/MarketingOverview.jsx'))
const MarketingCampaigns = lazy(() => import('./pages/MarketingCampaigns.jsx'))
const MarketingTracking = lazy(() => import('./pages/MarketingTracking.jsx'))
const MarketingAttribution = lazy(() => import('./pages/MarketingAttribution.jsx'))
const MarketingCatalog = lazy(() => import('./pages/MarketingCatalog.jsx'))
const MarketingSettings = lazy(() => import('./pages/MarketingSettings.jsx'))
const Stock = lazy(() => import('./pages/Stock.jsx'))
const Suppliers = lazy(() => import('./pages/Suppliers.jsx'))
const SupplierDetails = lazy(() => import('./pages/SupplierDetails.jsx'))
const Purchases = lazy(() => import('./pages/Purchases.jsx'))
const CreatePurchase = lazy(() => import('./pages/CreatePurchase.jsx'))
const PurchaseDetails = lazy(() => import('./pages/PurchaseDetails.jsx'))
const Payments = lazy(() => import('./pages/Payments.jsx'))
const PurchaseReturns = lazy(() => import('./pages/PurchaseReturns.jsx'))
const PurchaseReturnDetails = lazy(() => import('./pages/PurchaseReturnDetails.jsx'))

function RequireAuth({ children }) {
  const { admin, loading } = useAuth()
  const { t } = useLanguage()

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-surface-950">
        <Spinner label={t('loadingData')} />
      </div>
    )
  }
  if (!admin) return <Navigate to="/login" replace />
  return children
}

export default function App() {
  useAdminFavicon()

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <AdminLayout />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />

        <Route
          path="dashboard"
          element={
            <PermissionGate permission="DASHBOARD_VIEW" showDeniedView>
              <Dashboard />
            </PermissionGate>
          }
        />
        <Route
          path="visitors"
          element={
            <PermissionGate permission="DASHBOARD_VIEW" showDeniedView>
              <Visitors />
            </PermissionGate>
          }
        />

        <Route
          path="orders"
          element={
            <PermissionGate permission="ORDERS_VIEW" showDeniedView>
              <Orders />
            </PermissionGate>
          }
        />
        <Route
          path="orders/new"
          element={
            <PermissionGate permission="ORDERS_CREATE" showDeniedView>
              <CreateOrder />
            </PermissionGate>
          }
        />
        <Route
          path="orders/:id"
          element={
            <PermissionGate permission="ORDERS_VIEW" showDeniedView>
              <OrderDetails />
            </PermissionGate>
          }
        />

        <Route
          path="products"
          element={
            <PermissionGate permission="PRODUCTS_VIEW" showDeniedView>
              <Products />
            </PermissionGate>
          }
        />
        <Route
          path="products/new"
          element={
            <PermissionGate permission="PRODUCTS_CREATE" showDeniedView>
              <ProductForm />
            </PermissionGate>
          }
        />
        <Route
          path="products/:id/edit"
          element={
            <PermissionGate permission="PRODUCTS_UPDATE" showDeniedView>
              <ProductForm />
            </PermissionGate>
          }
        />

        <Route
          path="packages"
          element={
            <PermissionGate permission="PACKAGES_VIEW" showDeniedView>
              <Packages />
            </PermissionGate>
          }
        />
        <Route
          path="packages/new"
          element={
            <PermissionGate permission="PACKAGES_CREATE" showDeniedView>
              <PackageForm />
            </PermissionGate>
          }
        />
        <Route
          path="packages/:id/edit"
          element={
            <PermissionGate permission="PACKAGES_UPDATE" showDeniedView>
              <PackageForm />
            </PermissionGate>
          }
        />

        <Route
          path="categories"
          element={
            <PermissionGate permission="CATEGORIES_VIEW" showDeniedView>
              <Categories />
            </PermissionGate>
          }
        />

        <Route
          path="stock"
          element={
            <PermissionGate permission="STOCK_VIEW" showDeniedView>
              <Stock />
            </PermissionGate>
          }
        />

        {/* Procurement / Suppliers */}
        <Route
          path="suppliers"
          element={
            <PermissionGate permission="SUPPLIERS_VIEW" showDeniedView>
              <Suppliers />
            </PermissionGate>
          }
        />
        <Route
          path="suppliers/:id"
          element={
            <PermissionGate permission="SUPPLIERS_VIEW" showDeniedView>
              <SupplierDetails />
            </PermissionGate>
          }
        />

        <Route
          path="purchases"
          element={
            <PermissionGate permission="PURCHASES_VIEW" showDeniedView>
              <Purchases />
            </PermissionGate>
          }
        />
        <Route
          path="purchases/new"
          element={
            <PermissionGate permission="PURCHASES_MANAGE" showDeniedView>
              <CreatePurchase />
            </PermissionGate>
          }
        />
        <Route
          path="purchases/:id"
          element={
            <PermissionGate permission="PURCHASES_VIEW" showDeniedView>
              <PurchaseDetails />
            </PermissionGate>
          }
        />

        <Route
          path="payments"
          element={
            <PermissionGate permission="PAYMENTS_VIEW" showDeniedView>
              <Payments />
            </PermissionGate>
          }
        />

        <Route
          path="purchase-returns"
          element={
            <PermissionGate permission="RETURNS_VIEW" showDeniedView>
              <PurchaseReturns />
            </PermissionGate>
          }
        />
        <Route
          path="purchase-returns/:id"
          element={
            <PermissionGate permission="RETURNS_VIEW" showDeniedView>
              <PurchaseReturnDetails />
            </PermissionGate>
          }
        />

        <Route
          path="finance"
          element={
            <PermissionGate permission="FINANCE_VIEW" showDeniedView>
              <Finance />
            </PermissionGate>
          }
        />
        <Route
          path="sadaqat"
          element={
            <PermissionGate permission="FINANCE_VIEW" showDeniedView>
              <Sadaqat />
            </PermissionGate>
          }
        />

        <Route
          path="customers"
          element={
            <PermissionGate permission="CUSTOMERS_VIEW" showDeniedView>
              <Customers />
            </PermissionGate>
          }
        />

        <Route
          path="banners"
          element={
            <PermissionGate permission="BANNERS_VIEW" showDeniedView>
              <Banners />
            </PermissionGate>
          }
        />

        {/* Marketing & Meta Ads */}
        <Route
          path="marketing"
          element={
            <PermissionGate permission="MARKETING_VIEW" showDeniedView>
              <MarketingOverview />
            </PermissionGate>
          }
        />
        <Route
          path="marketing/campaigns"
          element={
            <PermissionGate permission="MARKETING_VIEW" showDeniedView>
              <MarketingCampaigns />
            </PermissionGate>
          }
        />
        <Route
          path="marketing/tracking"
          element={
            <PermissionGate permission="MARKETING_VIEW" showDeniedView>
              <MarketingTracking />
            </PermissionGate>
          }
        />
        <Route
          path="marketing/attribution"
          element={
            <PermissionGate permission="MARKETING_VIEW" showDeniedView>
              <MarketingAttribution />
            </PermissionGate>
          }
        />
        <Route
          path="marketing/catalog"
          element={
            <PermissionGate permission="MARKETING_VIEW" showDeniedView>
              <MarketingCatalog />
            </PermissionGate>
          }
        />
        <Route
          path="marketing/settings"
          element={
            <PermissionGate permission="MARKETING_VIEW" showDeniedView>
              <MarketingSettings />
            </PermissionGate>
          }
        />

        <Route
          path="admin-team"
          element={
            <PermissionGate permission="ADMIN_USERS_VIEW" showDeniedView>
              <AdminTeam />
            </PermissionGate>
          }
        />

        <Route
          path="activity-log"
          element={
            <PermissionGate permission="ACTIVITY_LOG_VIEW" showDeniedView>
              <ActivityLog />
            </PermissionGate>
          }
        />

        <Route
          path="security"
          element={
            <SecuritySettings />
          }
        />

        <Route
          path="store-settings"
          element={
            <PermissionGate permission="STORE_SETTINGS_VIEW" showDeniedView>
              <StoreSettings />
            </PermissionGate>
          }
        />

        <Route
          path="shipping-settings"
          element={
            <PermissionGate permission="SHIPPING_VIEW" showDeniedView>
              <ShippingSettings />
            </PermissionGate>
          }
        />

        <Route path="settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
