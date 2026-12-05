export interface SupabaseStaffIdentity {
  legacy_staff_id: string;
  staff_role: 'Admin' | 'Seller';
}

interface SupabaseSession {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: { id: string; email?: string; user_metadata?: Record<string, unknown> };
  identity: SupabaseStaffIdentity;
}

const SESSION_KEY = 'mh_supabase_staff_session';
const configuredUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const configuredKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
const sessionListeners = new Set<(user: any) => void>();
let activeSession: SupabaseSession | null = null;
let restoreStarted: Promise<void> | null = null;

function projectConfig() {
  const origin = new URL(configuredUrl);
  if (origin.protocol !== 'https:' || origin.username || origin.password || !configuredKey) {
    throw new Error('Supabase staff sign-in is not configured for this deployment.');
  }
  return { origin, apiKey: configuredKey };
}

function storedSession(): SupabaseSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (typeof value?.access_token !== 'string' || typeof value?.refresh_token !== 'string' ||
      !value?.user?.id || !value?.identity?.legacy_staff_id ||
      !['Admin', 'Seller'].includes(value?.identity?.staff_role)) return null;
    return value as SupabaseSession;
  } catch {
    return null;
  }
}

function asAppUser(session: SupabaseSession | null) {
  if (!session) return null;
  return {
    uid: session.identity.legacy_staff_id,
    email: session.user.email || null,
    displayName: String(session.user.user_metadata?.full_name || session.user.user_metadata?.name || ''),
    isAnonymous: false,
    supabaseUserId: session.user.id,
    supabaseStaffIdentity: session.identity,
    getIdToken: async () => session.access_token,
  };
}

function emitSession() {
  const user = asAppUser(activeSession);
  for (const listener of sessionListeners) listener(user);
}

async function resolveIdentity(accessToken: string): Promise<SupabaseStaffIdentity> {
  const { origin, apiKey } = projectConfig();
  const response = await fetch(new URL('/rest/v1/rpc/current_staff_identity', origin), {
    method: 'POST',
    headers: { apikey: apiKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Supabase could not verify this employee role.');
  const identities = await response.json();
  if (!Array.isArray(identities) || identities.length !== 1) {
    throw new Error('This Supabase account is not assigned an active employee role.');
  }
  const identity = identities[0];
  if (typeof identity?.legacy_staff_id !== 'string' || !identity.legacy_staff_id ||
    !['Admin', 'Seller'].includes(identity.staff_role)) throw new Error('Invalid Supabase staff role.');
  return identity;
}

async function validateSession(session: Omit<SupabaseSession, 'identity'> & { identity?: SupabaseStaffIdentity }) {
  const identity = session.identity || await resolveIdentity(session.access_token);
  return { ...session, identity } as SupabaseSession;
}

function saveSession(session: SupabaseSession | null) {
  activeSession = session;
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {}
  emitSession();
}

async function refreshSession(session: SupabaseSession): Promise<SupabaseSession> {
  const { origin, apiKey } = projectConfig();
  const response = await fetch(new URL('/auth/v1/token?grant_type=refresh_token', origin), {
    method: 'POST',
    headers: { apikey: apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Supabase employee session expired. Sign in again.');
  const value = await response.json();
  if (!value?.access_token || !value?.refresh_token || !value?.user?.id) {
    throw new Error('Supabase returned an invalid employee session.');
  }
  return validateSession({
    access_token: value.access_token,
    refresh_token: value.refresh_token,
    expires_at: Date.now() + Number(value.expires_in || 3600) * 1000,
    user: value.user,
  });
}

async function restoreSession() {
  if (restoreStarted) return restoreStarted;
  restoreStarted = (async () => {
    let session = storedSession();
    if (session) {
      try {
        if (session.expires_at <= Date.now() + 60000) session = await refreshSession(session);
        else session = await validateSession(session);
        activeSession = session;
        localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      } catch {
        activeSession = null;
        localStorage.removeItem(SESSION_KEY);
      }
    }
  })();
  return restoreStarted;
}

export async function signInSupabaseStaff(email: string, password: string) {
  const { origin, apiKey } = projectConfig();
  const response = await fetch(new URL('/auth/v1/token?grant_type=password', origin), {
    method: 'POST',
    headers: { apikey: apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), password }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Supabase employee sign-in failed. Check the account and password.');
  const value = await response.json();
  if (!value?.access_token || !value?.refresh_token || !value?.user?.id) {
    throw new Error('Supabase did not return an employee session.');
  }
  const session = await validateSession({
    access_token: value.access_token,
    refresh_token: value.refresh_token,
    expires_at: Date.now() + Number(value.expires_in || 3600) * 1000,
    user: value.user,
  });
  saveSession(session);
  return { user: asAppUser(session), identity: session.identity, accessToken: session.access_token };
}

export async function createSupabaseStaffAccount(
  email: string,
  password: string,
  name: string,
  staffRole: 'Admin' | 'Seller',
) {
  const manager = await supabaseStaffAuth.getSession();
  if (!manager || manager.identity.staff_role !== 'Admin') {
    throw new Error('Only an authenticated administrator can create staff accounts.');
  }
  const { origin, apiKey } = projectConfig();
  const response = await fetch(new URL('/auth/v1/signup', origin), {
    method: 'POST',
    headers: { apikey: apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), password, data: { full_name: name.trim() } }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Supabase could not create the employee account. Check whether this email is already registered.');
  const result = await response.json();
  const createdUser = result?.user || result;
  if (typeof createdUser?.id !== 'string') {
    throw new Error('Supabase created no employee account ID.');
  }
  const linkResponse = await fetch(new URL('/rest/v1/rpc/link_oms_staff_identity', origin), {
    method: 'POST',
    headers: { apikey: apiKey, Authorization: `Bearer ${manager.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_user_id: createdUser.id, p_legacy_staff_id: createdUser.id, p_staff_role: staffRole }),
    signal: AbortSignal.timeout(15000),
  });
  if (!linkResponse.ok) {
    throw new Error('The login account was created, but its employee role could not be linked. Apply the latest Supabase staff migration and retry role assignment.');
  }
  return { id: createdUser.id, email: createdUser.email || email.trim() };
}

export async function setSupabaseStaffRole(legacyStaffId: string, staffRole: 'Admin' | 'Seller') {
  const manager = await supabaseStaffAuth.getSession();
  if (!manager || manager.identity.staff_role !== 'Admin') throw new Error('Only an authenticated administrator can change staff roles.');
  const { origin, apiKey } = projectConfig();
  const response = await fetch(new URL('/rest/v1/rpc/set_oms_staff_role', origin), {
    method: 'POST',
    headers: { apikey: apiKey, Authorization: `Bearer ${manager.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_legacy_staff_id: legacyStaffId, p_staff_role: staffRole }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('Supabase could not update the employee role.');
}

export async function deactivateSupabaseStaff(legacyStaffId: string) {
  const manager = await supabaseStaffAuth.getSession();
  if (!manager || manager.identity.staff_role !== 'Admin') throw new Error('Only an authenticated administrator can deactivate staff.');
  const { origin, apiKey } = projectConfig();
  const response = await fetch(new URL('/rest/v1/rpc/deactivate_oms_staff_identity', origin), {
    method: 'POST',
    headers: { apikey: apiKey, Authorization: `Bearer ${manager.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_legacy_staff_id: legacyStaffId }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('Supabase could not deactivate the employee account.');
}

export const supabaseStaffAuth = {
  onAuthStateChanged(callback: (user: any) => void) {
    sessionListeners.add(callback);
    void restoreSession().finally(() => callback(asAppUser(activeSession)));
    return () => sessionListeners.delete(callback);
  },
  onIdTokenChanged(callback: (user: any) => void) {
    return this.onAuthStateChanged(callback);
  },
  getSession: async () => {
    await restoreSession();
    if (activeSession && activeSession.expires_at <= Date.now() + 60000) {
      try { saveSession(await refreshSession(activeSession)); }
      catch { saveSession(null); }
    }
    return activeSession;
  },
  logout: async () => {
    const session = await supabaseStaffAuth.getSession();
    if (session) {
      const { origin, apiKey } = projectConfig();
      await fetch(new URL('/auth/v1/logout', origin), {
        method: 'POST', headers: { apikey: apiKey, Authorization: `Bearer ${session.access_token}` },
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});
    }
    saveSession(null);
  },
  sendPasswordResetEmail: async (email: string) => {
    const { origin, apiKey } = projectConfig();
    const response = await fetch(new URL('/auth/v1/recover', origin), {
      method: 'POST', headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim() }), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('Could not send the Supabase password reset email.');
  },
};
