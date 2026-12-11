// Request authentication: user JWTs and service-role calls (cron workers).
import { timingSafeEqual } from './crypto.ts';
import { optionalEnv } from './env.ts';
import { HttpError } from './http.ts';
import { adminClient } from './supabase.ts';

export interface AuthedUser {
  id: string;
  email: string | null;
}

function bearer(req: Request): string | null {
  const header = req.headers.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1]!.trim() : null;
}

/** Verifies the Supabase JWT and returns the user. user_id is never taken from the request body. */
export async function requireUser(req: Request): Promise<AuthedUser> {
  const token = bearer(req);
  if (!token) throw new HttpError(401, 'unauthorized', 'Please sign in again.');
  const { data, error } = await adminClient().auth.getUser(token);
  if (error || !data.user)
    throw new HttpError(401, 'unauthorized', 'Your session has expired. Please sign in again.');
  return { id: data.user.id, email: data.user.email ?? null };
}

/** Decodes a JWT payload without verifying it (verification happens at the platform gateway). */
function jwtRole(token: string): string | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const json = atob(
      part
        .replace(/-/g, '+')
        .replace(/_/g, '/')
        .padEnd(Math.ceil(part.length / 4) * 4, '='),
    );
    const role = (JSON.parse(json) as { role?: unknown }).role;
    return typeof role === 'string' ? role : null;
  } catch {
    return null;
  }
}

/**
 * Only allows calls carrying a service-role credential (pg_cron / internal calls).
 *
 * Accepted:
 *  1. An exact match with any service/secret key the runtime exposes. Newer projects expose the
 *     new-format secret key in SUPABASE_SERVICE_ROLE_KEY, so a legacy JWT stored in Vault no longer
 *     matches it byte-for-byte.
 *  2. A JWT whose role claim is `service_role`. Every function that calls this keeps
 *     verify_jwt = true, so the Supabase gateway has already verified the signature against the
 *     project's JWT secret before the request reaches us.
 */
export function requireServiceRole(req: Request): void {
  const token = bearer(req);
  const keys = [optionalEnv('SUPABASE_SERVICE_ROLE_KEY'), optionalEnv('SUPABASE_SECRET_KEY')].filter(
    (k): k is string => !!k,
  );
  const ok = !!token && (keys.some((k) => timingSafeEqual(token, k)) || jwtRole(token) === 'service_role');
  if (!ok) throw new HttpError(401, 'unauthorized', 'Service role required.');
}

export function clientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-real-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown'
  );
}
