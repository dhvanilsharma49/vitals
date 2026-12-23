/** Only ever send an approval back to Claude's own sign-in address. */
export function trustedReturn(u) {
  try { const x = new URL(u); return x.origin === 'https://claude.ai' && x.pathname === '/api/mcp/auth_callback' && !x.username && !x.password; } catch { return false; }
}
