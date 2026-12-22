import { NavLink } from "react-router-dom";
import {
  Archive, Clock3, FileText, Fingerprint, Info, LayoutDashboard, LogOut, ShieldCheck, UploadCloud, UserRoundCheck,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

const links = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/upload", label: "Evidence Upload", icon: UploadCloud },
  { to: "/analysis", label: "Duplicate Analysis", icon: Fingerprint },
  { to: "/history", label: "History", icon: Clock3 },
  { to: "/library", label: "Evidence Library", icon: Archive },
  { to: "/reports", label: "Reports", icon: FileText },
  { to: "/about", label: "About", icon: Info },
  { to: "/access-requests", label: "Account Requests", icon: UserRoundCheck, adminOnly: true },
];

export default function AppLayout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand">
          <span className="brand-mark"><Fingerprint size={22} /></span>
          <span><strong>PIXELTRACE</strong><small>FORENSIC IMAGING</small></span>
        </NavLink>
        <nav>
          {links.filter(({ adminOnly }) => !adminOnly || user?.role === "admin").map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} title={label} className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}>
              <Icon size={18} /><span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-account">
          <div><strong>{user?.username}</strong><small>{user?.role === "admin" ? "Administrator" : "Investigator"}</small></div>
          <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => { logout(); navigate("/login", { replace: true }); }}>
            <LogOut size={17} />
          </button>
        </div>
        <div className="integrity"><ShieldCheck size={18} /><div><strong>Read-only analysis</strong><small>Evidence remains unchanged</small></div></div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
