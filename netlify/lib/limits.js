// Daily limit on AI reads (Claude calls), enforced on the server before calling Claude.
export const DAILY_READS = 10;

// Accounts with a bigger limit. Matched on the email from the verified session.
// The shared demo account (for the professor) gets 20 a day.
export const DEMO_EMAIL = 'demo@invoicepilot.test';
const BIGGER_LIMITS = { '04munoznicolas@gmail.com': 50, [DEMO_EMAIL]: 20 };

/** The shared demo login: its emails are shown on screen, never sent. */
export function isDemo(user) {
  return String((user && user.email) || '').toLowerCase() === DEMO_EMAIL;
}

export function dailyLimitFor(user) {
  const email = String((user && user.email) || '').toLowerCase();
  const confirmed = !!(user && (user.email_confirmed_at || user.confirmed_at)); // Google sign-ins + the demo user are confirmed
  return (confirmed && BIGGER_LIMITS[email]) || DAILY_READS;
}

export function limitMessage(limit) {
  return 'Daily limit reached (' + limit + ' invoices). Try again tomorrow.';
}
