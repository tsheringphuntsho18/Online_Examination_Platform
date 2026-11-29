// Which email domains may hold an account. ALLOWED_EMAIL_DOMAINS="rub.edu.bt" (comma-separated; empty = any).
// A domain also admits its subdomains: rub.edu.bt allows name@rub.edu.bt and name@cst.rub.edu.bt.
import { AppError } from '@exam/common';

export function createEmailPolicy(raw = '') {
  const domains = raw
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);

  const isAllowed = (email) => {
    if (!domains.length) return true;
    const host = String(email).trim().toLowerCase().split('@').pop();
    return domains.some((d) => host === d || host.endsWith(`.${d}`));
  };

  return {
    domains,
    isAllowed,
    assertAllowed(email) {
      if (isAllowed(email)) return;
      const list = domains.map((d) => `@${d}`).join(' or ');
      throw new AppError(400, 'EMAIL_DOMAIN_NOT_ALLOWED', `Please use your ${list} email address`, { allowedDomains: domains });
    },
  };
}
