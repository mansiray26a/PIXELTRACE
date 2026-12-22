import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";

const AboutPage = lazy(() => import("./pages/AboutPage"));
const AnalysisPage = lazy(() => import("./pages/AnalysisPage"));
const ComparisonPage = lazy(() => import("./pages/ComparisonPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const EvidenceLibraryPage = lazy(() => import("./pages/EvidenceLibraryPage"));
const HistoryPage = lazy(() => import("./pages/HistoryPage"));
const LandingPage = lazy(() => import("./pages/LandingPage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const UploadPage = lazy(() => import("./pages/UploadPage"));

export default function App() {
  return (
    <Suspense fallback={<div className="loading-screen">Loading PIXELTRACE...</div>}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/upload" element={<UploadPage />} />
        <Route path="/analysis" element={<AnalysisPage />} />
        <Route path="/comparison/:a/:b" element={<ComparisonPage />} />
        <Route path="/library" element={<EvidenceLibraryPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/about" element={<AboutPage />} />
      </Routes>
    </Suspense>
  );
}
