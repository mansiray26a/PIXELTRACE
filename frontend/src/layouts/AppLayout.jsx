import { useEffect, useState } from "react";
import {
  Archive, ArrowLeftRight, BarChart3, ChevronRight, Clock3, FileText, Fingerprint,
  Info, LayoutDashboard, LogOut, Menu, PanelLeftClose, PanelLeftOpen, ShieldCheck,
  UploadCloud, UserRoundCheck, X,
} from "lucide-react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import "../styles/internal.css";

const navigation = [
  {
    label: "Workspace",
    items: [
      { to: "/dashboard", label: "Overview", icon: LayoutDashboard, end: true },
      { to: "/analytics", label: "Analytics", icon: BarChart3, end: true },
      { to: "/library", label: "Evidence", icon: Archive },
      { to: "/upload", label: "Upload Evidence", icon: UploadCloud },
    ],
  },
  {
    label: "Analysis",
    items: [
      { to: "/analysis", label: "Run Analysis", icon: Fingerprint, end: true },
      { to: "/analysis#exact-duplicates", label: "Exact Duplicates", icon: Fingerprint, anchor: true },
      { to: "/analysis#near-duplicates", label: "Near Duplicates", icon: Fingerprint, anchor: true },
      { to: "/analysis#comparison-workspace", label: "Comparison Workspace", icon: ArrowLeftRight, anchor: true },
      { to: "/analysis#analysis-history", label: "Analysis History", icon: Clock3, anchor: true },
    ],
  },
  {
    label: "Investigation",
    items: [
      { to: "/analysis#evidence-clusters", label: "Evidence Clusters", icon: Fingerprint, anchor: true },
      { to: "/analysis#review-queue", label: "Review Queue", icon: ShieldCheck, anchor: true },
      { to: "/analysis#confirmed-findings", label: "Confirmed Findings", icon: ShieldCheck, anchor: true },
      { to: "/history", label: "Evidence History", icon: Clock3 },
    ],
  },
  {
    label: "Reporting",
    items: [
      { to: "/reports", label: "Reports", icon: FileText },
      { to: "/audit", label: "Audit History", icon: ShieldCheck, adminOnly: true },
    ],
  },
  {
    label: "Reference",
    items: [{ to: "/about", label: "Method & Limits", icon: Info }],
  },
];

const pageNames = [
  ["/dashboard", "Overview"],
  ["/analytics", "Analytics"],
  ["/library", "Evidence"],
  ["/upload", "Upload Evidence"],
  ["/analysis", "Analysis"],
  ["/comparison", "Comparison Workspace"],
  ["/history", "Evidence History"],
  ["/reports", "Reports"],
  ["/audit", "Audit History"],
  ["/about", "Method & Limits"],
  ["/access-requests", "Account Requests"],
];

export default function AppLayout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const currentPage = pageNames.find(([path]) => location.pathname.startsWith(path))?.[1] || "Workspace";

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.hash]);

  const closeAndNavigate = () => setMobileOpen(false);

  return (
    <div className={`app-shell${collapsed ? " sidebar-collapsed" : ""}${mobileOpen ? " mobile-nav-open" : ""}`}>
      {mobileOpen && <button className="mobile-nav-scrim" aria-label="Close navigation" onClick={closeAndNavigate} />}
      <aside className="sidebar" aria-label="Application navigation">
        <div className="sidebar-brand-row">
          <Link to="/dashboard" className="brand" aria-label="PIXELTRACE overview">
            <span className="brand-mark"><Fingerprint size={19} /></span>
            <span className="brand-copy"><strong>PIXELTRACE</strong><small>FORENSIC WORKSPACE</small></span>
          </Link>
          <button
            className="sidebar-collapse-button"
            type="button"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed(value => !value)}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
          <button className="mobile-nav-close" type="button" aria-label="Close navigation" onClick={closeAndNavigate}><X size={18} /></button>
        </div>

        <nav className="workspace-nav">
          {navigation.map(group => (
            <section className="nav-group" key={group.label} aria-label={group.label}>
              <h2>{group.label}</h2>
              {group.items.filter(item => !item.adminOnly || user?.role === "admin").map(({ to, label, icon: Icon, end, anchor }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  title={collapsed ? label : undefined}
                  className={() => {
                    const target = new URL(to, window.location.origin);
                    const matches = location.pathname === target.pathname
                      && (anchor ? location.hash === target.hash : !location.hash);
                    return `nav-item${matches ? " active" : ""}`;
                  }}
                  onClick={closeAndNavigate}
                >
                  <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
                </NavLink>
              ))}
            </section>
          ))}
          {user?.role === "admin" && (
            <section className="nav-group" aria-label="Administration">
              <h2>Administration</h2>
              <NavLink to="/access-requests" title={collapsed ? "Account Requests" : undefined} className={({ isActive }) => `nav-item${isActive ? " active" : ""}`} onClick={closeAndNavigate}>
                <UserRoundCheck size={17} strokeWidth={1.8} /><span>Account Requests</span>
              </NavLink>
            </section>
          )}
        </nav>

        <div className="integrity">
          <ShieldCheck size={17} />
          <div><strong>Evidence integrity</strong><small>Original payloads remain unchanged</small></div>
        </div>
        <div className="sidebar-account">
          <span className="account-avatar">{user?.username?.slice(0, 1).toUpperCase() || "U"}</span>
          <div className="account-copy"><strong>{user?.username}</strong><small>{user?.role === "admin" ? "Administrator" : "Analyst"}</small></div>
          <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => { logout(); navigate("/login", { replace: true }); }}>
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="workspace-topbar">
          <button className="mobile-nav-trigger" type="button" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={19} /></button>
          <div className="workspace-breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{currentPage}</strong></div>
          <div className="topbar-meta"><span className="connection-indicator" />Local evidence workspace</div>
        </header>
        <div className="page-content">{children}</div>
      </main>
    </div>
  );
}
