import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Field, Icon, Modal, Spinner, useToast } from './ui.jsx';

export default function ChangePassword({ open, onClose, admin = false }) {
  const { push } = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setError('');
      setBusy(false);
    }
  }, [open]);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const data = await api('/auth/password/request', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      if (data.changed) {
        push(data.message, 'success', 7000);
        onClose?.();
        window.setTimeout(() => window.location.assign(admin ? '/admin' : '/login?changed=1'), 900);
        return;
      }
      push(data.message || 'Password changed.', 'success', 7000);
      onClose?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title="Change password"
      description="Choose a strong password. For member accounts, the change signs out every other device."
      size="sm"
      hideClose={busy}
    >
      <form className="stack" onSubmit={submit}>
        {error && <div className="mini-note warn" role="alert">{error}</div>}
        <Field label="Current password">
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            required
          />
        </Field>
        <Field label="New password" hint="At least 8 characters with letters and numbers.">
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            minLength={8}
            required
          />
        </Field>
        <Field label="Confirm new password" error={confirmPassword && newPassword !== confirmPassword ? 'Passwords do not match.' : ''}>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            minLength={8}
            required
          />
        </Field>
        <div className="mini-note">
          <Icon name="shield" size={14} /> {admin
            ? 'Changing the admin password signs out every session, including this one.'
            : 'After confirming, every other device is signed out. This device stays signed in.'}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <><Spinner small label="Changing password" /> Changing…</> : 'Change password'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
