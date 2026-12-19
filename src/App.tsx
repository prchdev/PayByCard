import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { useSeoMeta } from './seo/useSeoMeta';
import CookieConsent, { initDefaultConsent } from './components/CookieConsent';

initDefaultConsent();

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}
import Navigation from './components/Navigation';
import Footer from './components/Footer';
import Home from './pages/Home';
import About from './pages/About';
import TermsOfService from './pages/TermsOfService';
import Privacy from './pages/Privacy';
import RefundPolicy from './pages/RefundPolicy';
import Contact from './pages/Contact';
import FraudReporting from './pages/FraudReporting';
import FAQ from './pages/FAQ';
import Register from './pages/Register';
import Login from './pages/Login';
import VerifyOTP from './pages/VerifyOTP';
import ForgotPassword from './pages/ForgotPassword';
import KYCVerification from './pages/KYCVerification';
import Dashboard from './pages/Dashboard';
import ChangePassword from './pages/ChangePassword';
import MyBeneficiaries from './pages/MyBeneficiaries';
import MyCards from './pages/MyCards';
import BusinessIntegration from './pages/BusinessIntegration';
import MyBankAccounts from './pages/MyBankAccounts';
import MakePayment from './pages/MakePayment';
import PaymentGateway from './pages/PaymentGateway';
import HelpSupport from './pages/HelpSupport';
import MyTransactions from './pages/MyTransactions';
import MyRewards from './pages/MyRewards';
import AdminLogin from './pages/admin/AdminLogin';
import AdminHome from './pages/admin/AdminHome';
import AdminKycVerification from './pages/admin/AdminKycVerification';
import AdminForgotPassword from './pages/admin/AdminForgotPassword';
import EmailSettings from './pages/admin/EmailSettings';
import AdminChangePassword from './pages/admin/AdminChangePassword';
import PaymentOption from './pages/admin/PaymentOption';
import PaymentGatewaySettings from './pages/admin/PaymentGatewaySettings';
import SMSSettings from './pages/admin/SMSSettings';
import AdminUserManagement from './pages/admin/AdminUserManagement';
import RolePermissions from './pages/admin/RolePermissions';
import PaymentLimits from './pages/admin/PaymentLimits';
import AdminSupportTickets from './pages/admin/AdminSupportTickets';
import PaymentCategories from './pages/admin/PaymentCategories';
import MasterSettings from './pages/admin/MasterSettings';
import MerchantOnboarding from './pages/MerchantOnboarding';
import DashboardLayout from './components/DashboardLayout';
import ManualPayout from './pages/admin/ManualPayout';
import PayoutSettings from './pages/admin/PayoutSettings';
import AdminReports from './pages/admin/AdminReports';
import AdminUserSummary from './pages/admin/AdminUserSummary';
import AdminNotifications from './pages/admin/AdminNotifications';
import BulkEmail from './pages/admin/BulkEmail';
import BulkSMS from './pages/admin/BulkSMS';
import KycMethodSettings from './pages/admin/KycMethodSettings';
import DashboardNotification from './pages/admin/DashboardNotification';
import AdminMerchantKyc from './pages/admin/AdminMerchantKyc';
import VendorManagement from './pages/admin/VendorManagement';
import Invoicing from './pages/admin/Invoicing';
import DatabaseBackup from './pages/admin/DatabaseBackup';
import PaymentGatewaySettlement from './pages/admin/PaymentGatewaySettlement';
import AdminOffers from './pages/admin/AdminOffers';
import AdminCoupons from './pages/admin/AdminCoupons';
import AdminVerifyCards from './pages/admin/AdminVerifyCards';
import BusinessSettings from './pages/admin/BusinessSettings';
import RewardsSettings from './pages/admin/RewardsSettings';
import BankingHolidays from './pages/admin/BankingHolidays';
import Offers from './pages/Offers';
function MainLayout({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();

  const handleNavigate = (page: string) => {
    if (page === 'home') {
      navigate('/');
    } else if (page === 'terms') {
      navigate('/terms-of-service');
    } else if (page === 'refund') {
      navigate('/refund-policy');
    } else if (page === 'fraud') {
      navigate('/fraud-reporting');
    } else {
      navigate(`/${page}`);
    }
  };

  // Map pathname to page name for Navigation component
  const getCurrentPage = () => {
    const path = location.pathname;
    if (path === '/') return 'home';
    if (path === '/about') return 'about';
    if (path === '/terms-of-service') return 'terms';
    if (path === '/privacy') return 'privacy';
    if (path === '/contact') return 'contact';
    if (path === '/refund-policy') return 'refund';
    if (path === '/fraud-reporting') return 'fraud';
    if (path === '/faq') return 'faq';
    if (path === '/offers') return 'offers';
    return '';
  };

  return (
    <div className="min-h-screen bg-white">
      <Navigation currentPage={getCurrentPage()} onNavigate={handleNavigate} />
      <main>{children}</main>
      <Footer onNavigate={handleNavigate} />
    </div>
  );
}


function SeoMetaUpdater() {
  useSeoMeta();
  return null;
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ScrollToTop />
        <SeoMetaUpdater />
        <Routes>
          <Route path="/" element={<MainLayout><Home /></MainLayout>} />
          <Route path="/about" element={<MainLayout><About /></MainLayout>} />
          <Route path="/faq" element={<MainLayout><FAQ /></MainLayout>} />
          <Route path="/terms-of-service" element={<MainLayout><TermsOfService /></MainLayout>} />
          <Route path="/privacy" element={<MainLayout><Privacy /></MainLayout>} />
          <Route path="/refund-policy" element={<MainLayout><RefundPolicy /></MainLayout>} />
          <Route path="/contact" element={<MainLayout><Contact /></MainLayout>} />
          <Route path="/fraud-reporting" element={<MainLayout><FraudReporting /></MainLayout>} />
          <Route path="/offers" element={<MainLayout><Offers /></MainLayout>} />
          <Route path="/register" element={<MainLayout><Register /></MainLayout>} />
          <Route path="/login" element={<MainLayout><Login /></MainLayout>} />
          <Route path="/verify-otp" element={<MainLayout><VerifyOTP /></MainLayout>} />
          <Route path="/forgot-password" element={<MainLayout><ForgotPassword /></MainLayout>} />
          <Route path="/kyc-verification" element={<MainLayout><KYCVerification /></MainLayout>} />
          <Route element={<DashboardLayout />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/change-password" element={<ChangePassword />} />
            <Route path="/my-bank-accounts" element={<MyBankAccounts />} />
            <Route path="/my-beneficiaries" element={<MyBeneficiaries />} />
            <Route path="/my-cards" element={<MyCards />} />
            <Route path="/business-integration" element={<BusinessIntegration />} />
            <Route path="/make-payment" element={<MakePayment />} />
            <Route path="/my-transactions" element={<MyTransactions />} />
            <Route path="/my-rewards" element={<MyRewards />} />
            <Route path="/help-support" element={<HelpSupport />} />
          </Route>
          <Route path="/payment-gateway" element={<PaymentGateway />} />
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin/forgot-password" element={<AdminForgotPassword />} />
          <Route path="/admin/dashboard" element={<AdminHome />} />
          <Route path="/admin/kyc-verification" element={<AdminKycVerification />} />
          <Route path="/admin/payment-option" element={<PaymentOption />} />
          <Route path="/admin/payment-charges" element={<Navigate to="/admin/payment-option" replace />} />
          <Route path="/admin/payment-gateway-settings" element={<PaymentGatewaySettings />} />
          <Route path="/admin/email-settings" element={<EmailSettings />} />
          <Route path="/admin/sms-settings" element={<SMSSettings />} />
          <Route path="/admin/change-password" element={<AdminChangePassword />} />
          <Route path="/admin/user-management" element={<AdminUserManagement />} />
          <Route path="/admin/role-permissions" element={<RolePermissions />} />
          <Route path="/admin/payment-limits" element={<PaymentLimits />} />
          <Route path="/admin/support-tickets" element={<AdminSupportTickets />} />
          <Route path="/admin/payment-categories" element={<PaymentCategories />} />
          <Route path="/admin/master-settings" element={<MasterSettings />} />
          <Route path="/admin/manual-payout" element={<ManualPayout />} />
          <Route path="/admin/payout-settings" element={<PayoutSettings />} />
          <Route path="/admin/reports" element={<AdminReports />} />
          <Route path="/admin/user-summary" element={<AdminUserSummary />} />
          <Route path="/admin/kyc-method" element={<KycMethodSettings />} />
          <Route path="/admin/merchant-kyc" element={<AdminMerchantKyc />} />
          <Route path="/admin/dashboard-notification" element={<DashboardNotification />} />
          <Route path="/admin/mobile-notifications" element={<AdminNotifications />} />
          <Route path="/admin/bulk-email" element={<BulkEmail />} />
          <Route path="/admin/bulk-sms" element={<BulkSMS />} />
          <Route path="/admin/vendor-management" element={<VendorManagement />} />
          <Route path="/admin/invoicing" element={<Invoicing />} />
          <Route path="/admin/database-backup" element={<DatabaseBackup />} />
          <Route path="/admin/gateway-settlement" element={<PaymentGatewaySettlement />} />
          <Route path="/admin/offers" element={<AdminOffers />} />
          <Route path="/admin/coupons" element={<AdminCoupons />} />
          <Route path="/admin/verify-cards" element={<AdminVerifyCards />} />
          <Route path="/admin/business-settings" element={<BusinessSettings />} />
          <Route path="/admin/rewards-settings" element={<RewardsSettings />} />
          <Route path="/admin/banking-holidays" element={<BankingHolidays />} />
          <Route path="/merchant-onboarding" element={<MerchantOnboarding />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <CookieConsent />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
