import { initials } from '../lib.js';

// Shows the uploaded profile photo. If the user has no photo, it shows their initials.
export default function Avatar({ user, size = '', className = '' }) {
  const name = `${initials(user?.firstName, user?.lastName)}`;
  const classes = `avatar ${size} ${className}`.trim();
  if (user?.avatarUrl) {
    return (
      <img
        className={`${classes} avatar-photo`}
        src={user.avatarUrl}
        alt={user.fullName ? `${user.fullName} profile photo` : 'Profile photo'}
      />
    );
  }
  return <div className={classes} aria-hidden="true">{name}</div>;
}
