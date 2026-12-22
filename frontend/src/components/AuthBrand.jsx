import { Fingerprint } from "lucide-react";
import { Link } from "react-router-dom";

export default function AuthBrand() {
  return (
    <Link to="/" className="brand auth-page-brand" aria-label="PIXELTRACE home">
      <span className="brand-mark"><Fingerprint size={22} /></span>
      <span><strong>PIXELTRACE</strong><small>FORENSIC EVIDENCE REVIEW</small></span>
    </Link>
  );
}
