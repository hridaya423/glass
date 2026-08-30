import { useState } from "react";
import "./styles.css";

export function ZIndexStacking() {
  const [open, setOpen] = useState(true);

  return (
    <div className="page">
      <div className="header">
        <span>Workspace</span>
        <button
          className="menu-trigger"
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          Account
        </button>
        {open && (
          <div className="dropdown" role="menu">
            <div className="dropdown-item">Profile</div>
            <div className="dropdown-item">Billing</div>
            <div className="dropdown-item">Sign out</div>
          </div>
        )}
      </div>
      <div className="content">
        Scroll content goes here. The dropdown above should sit on top of the
        sticky header, not behind it.
      </div>
    </div>
  );
}
