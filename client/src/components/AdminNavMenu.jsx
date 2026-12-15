import { useEffect, useRef } from 'react';
import { Icon } from './ui.jsx';

export function AdminNavMenu({ open, onClose, onSelect, activeKey, onLogout }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!open || !ref.current) return;
    const node = ref.current;
    const focusable = node.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])');
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    const onKey = (event) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    first.focus();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <>
      <div
        className="admin-nav-overlay menu-overlay"
        aria-hidden="true"
        onClick={onClose}
      />
      <nav
        ref={ref}
        className="admin-nav-menu drawer"
        id="admin-menu-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Admin menu"
      >
        <div className="drawer-head">
          <div className="drawer-title">
            <Icon name="home" size={18} />
            <span>Admin console</span>
          </div>
          <button
            type="button"
            className="btn-icon round drawer-close"
            aria-label="Close admin menu"
            onClick={onClose}
          >
            <Icon name="close" size={17} />
          </button>
        </div>

        <div className="admin-nav-menu-links">
          {[
            { key: 'overview', label: 'Overview', icon: 'home' },
            { key: 'users', label: 'Users', icon: 'users' },
            { key: 'withdrawals', label: 'Withdrawals', icon: 'download' },
            { key: 'submissions', label: 'Submissions', icon: 'checkCircle' },
            { key: 'payments', label: 'Payments', icon: 'wallet' },
            { key: 'training', label: 'Training', icon: 'book' },
            { key: 'support', label: 'Support', icon: 'message' },
            { key: 'sudoku', label: 'Sudoku', icon: 'grid' },
            { key: 'account', label: 'Account', icon: 'shield' },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              className={`nav-link ${activeKey === item.key ? 'active' : ''}`}
              aria-current={activeKey === item.key ? 'page' : undefined}
              onClick={() => {
                onSelect(item.key);
                onClose();
              }}
            >
              <Icon name={item.icon} size={16} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        <div className="admin-nav-menu-foot">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: '100%', justifyContent: 'flex-start', border: '1px solid var(--line)', color: 'var(--ink-soft)' }}
            onClick={() => {
              onLogout();
              onClose();
            }}
          >
            <Icon name="logout" size={15} />
            Log out
          </button>
        </div>
      </nav>
    </>
  );
}
