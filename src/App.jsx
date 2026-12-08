import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom'
import { useEffect, Suspense } from 'react'
import { LanguageProvider } from './context/LanguageContext'
import { CartProvider } from './context/CartContext'
import { initMetaPixel, trackPageView, captureAttribution } from './utils/tracking'
import { updateFavicon } from './hooks/useStoreConfig'
import AnnouncementBar from './components/AnnouncementBar'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import CartDrawer from './components/CartDrawer'
import Toast from './components/Toast'
import Home from './pages/Home'
import AppErrorBoundary from './components/AppErrorBoundary'
import { lazyPage } from './utils/chunk-reload'
import { trackLiveView } from './utils/liveTracker'

const Shop = lazyPage(() => import('./pages/Shop'))
const BookDetails = lazyPage(() => import('./pages/BookDetails'))
const Packages = lazyPage(() => import('./pages/Packages'))
const PackageDetails = lazyPage(() => import('./pages/PackageDetails'))
const CartPage = lazyPage(() => import('./pages/CartPage'))
const Checkout = lazyPage(() => import('./pages/Checkout'))
const OrderSuccess = lazyPage(() => import('./pages/OrderSuccess'))
const TrackOrder = lazyPage(() => import('./pages/TrackOrder'))
const Favorites = lazyPage(() => import('./pages/Favorites'))
const About = lazyPage(() => import('./pages/About'))
const Contact = lazyPage(() => import('./pages/Contact'))
const LibraryEntry = lazyPage(() => import('./pages/LibraryEntry'))
const Shipping = lazyPage(() => import('./pages/Shipping'))
const Returns = lazyPage(() => import('./pages/Returns'))
const NotFound = lazyPage(() => import('./pages/NotFound'))

function RouteTracker() {
  const { pathname, search } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
    captureAttribution()
    trackPageView()
    trackLiveView(pathname)
  }, [pathname, search])
  return null
}

function Layout({ children }) {
  // Keyed on the path so leaving a crashed page clears the error.
  const { pathname } = useLocation()
  return (
    <div className="min-h-screen flex flex-col">
      <AnnouncementBar />
      <Navbar />
      <main className="flex-1">
        <AppErrorBoundary key={pathname}>{children}</AppErrorBoundary>
      </main>
      <Footer />
    </div>
  )
}

export default function App() {
  useEffect(() => {
    updateFavicon()
    initMetaPixel()
  }, [])

  return (
    <BrowserRouter>
      <LanguageProvider>
        <CartProvider>
          <RouteTracker />
          <Layout>
            <Suspense
              fallback={
                <div
                  className="min-h-[50vh] flex items-center justify-center"
                  aria-hidden="true"
                >
                  <div className="w-8 h-8 rounded-full border-2 border-[#8b2f9e]/20 border-t-[#8b2f9e] animate-spin" />
                </div>
              }
            >
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/shop" element={<Shop />} />
                <Route path="/book/:id" element={<BookDetails />} />
                <Route path="/packages" element={<Packages />} />
                <Route path="/package/:id" element={<PackageDetails />} />
                <Route path="/cart" element={<CartPage />} />
                <Route path="/checkout" element={<Checkout />} />
                <Route path="/order-success" element={<OrderSuccess />} />
                <Route path="/track-order" element={<TrackOrder />} />
                <Route path="/favorites" element={<Favorites />} />
                <Route path="/about" element={<About />} />
                <Route path="/contact" element={<Contact />} />
                <Route path="/account" element={<TrackOrder />} />
                <Route path="/library" element={<LibraryEntry />} />
                <Route path="/shipping" element={<Shipping />} />
                <Route path="/returns" element={<Returns />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </Layout>
          <CartDrawer />
          <Toast />
        </CartProvider>
      </LanguageProvider>
    </BrowserRouter>
  )
}
