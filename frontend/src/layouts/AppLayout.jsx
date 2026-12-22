import { NavLink } from "react-router-dom";
import {
  Archive, Clock3, FileText, Fingerprint, Info, LayoutDashboard, ShieldCheck, UploadCloud,
} from "lucide-react";

const links = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/upload", label: "Evidence Upload", icon: UploadCloud },
  { to: "/analysis", label: "Duplicate Analysis", icon: Fingerprint },
  { to: "/history", label: "History", icon: Clock3 },
  { to: "/library", label: "Evidence Library", icon: Archive },
  { to: "/reports", label: "Reports", icon: FileText },
  { to: "/about", label: "About", icon: Info },
];

export default function AppLayout({ children }) {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand">
          <span className="brand-mark"><Fingerprint size={22} /></span>
          <span><strong>PIXELTRACE</strong><small>FORENSIC IMAGING</small></span>
        </NavLink>
        <nav>
          {links.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}>
              <Icon size={18} /><span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="integrity"><ShieldCheck size={18} /><div><strong>Read-only analysis</strong><small>Evidence remains unchanged</small></div></div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
