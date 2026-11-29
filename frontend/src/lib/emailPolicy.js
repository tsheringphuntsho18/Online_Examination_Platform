// Allowed email domains come from the auth service (single source of truth: ALLOWED_EMAIL_DOMAINS).
import { useEffect, useState } from 'react';
import { get } from '../api.js';

export function useEmailDomains() {
  const [domains, setDomains] = useState([]);
  useEffect(() => {
    get('/api/auth/config')
      .then((c) => setDomains(c.allowedEmailDomains || []))
      .catch(() => {}); // the server still enforces the rule
  }, []);
  return domains;
}

/** Mirrors the server rule: exact domain or any subdomain of it. */
export function emailAllowed(email, domains) {
  if (!domains.length || !email.includes('@')) return true;
  const host = email.trim().toLowerCase().split('@').pop();
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

export const domainHint = (domains) => (domains.length ? `Use your ${domains.map((d) => `@${d}`).join(' or ')} email address` : undefined);
