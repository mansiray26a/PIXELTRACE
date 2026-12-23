import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import RequireAuth from "./layouts/RequireAuth";

const AboutPage = lazy(() => import("./pages/AboutPage"));
const AccessRequestsPage = lazy(() => import("./pages/AccessRequestsPage"));
const AnalysisPage = lazy(() => import("./pages/AnalysisPage"));
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage"));
const AuditHistoryPage = lazy(() => import("./pages/AuditHistoryPage"));
const ComparisonPage = lazy(() => import("./pages/ComparisonPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const EvidenceLibraryPage = lazy(() => import("./pages/EvidenceLibraryPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const HistoryPage = lazy(() => import("./pages/HistoryPage"));
const LandingPage = lazy(() => import("./pages/LandingPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const UploadPage = lazy(() => import("./pages/UploadPage"));

export default function App() {
  return (
    <Suspense fallback={<div className="loading-screen">Loading PIXELTRACE...</div>}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/access-requests" element={<RequireAuth adminOnly><AccessRequestsPage /></RequireAuth>} />
        <Route path="/audit" element={<RequireAuth adminOnly><AuditHistoryPage /></RequireAuth>} />
        <Route path="/dashboard" element={<RequireAuth><DashboardPage /></RequireAuth>} />
        <Route path="/analytics" element={<RequireAuth><AnalyticsPage /></RequireAuth>} />
        <Route path="/upload" element={<RequireAuth><UploadPage /></RequireAuth>} />
        <Route path="/analysis" element={<RequireAuth><AnalysisPage /></RequireAuth>} />
        <Route path="/comparison/:a/:b" element={<RequireAuth><ComparisonPage /></RequireAuth>} />
        <Route path="/library" element={<RequireAuth><EvidenceLibraryPage /></RequireAuth>} />
        <Route path="/history" element={<RequireAuth><HistoryPage /></RequireAuth>} />
        <Route path="/reports" element={<RequireAuth><ReportsPage /></RequireAuth>} />
        <Route path="/about" element={<RequireAuth><AboutPage /></RequireAuth>} />
      </Routes>
    </Suspense>
  );
}
