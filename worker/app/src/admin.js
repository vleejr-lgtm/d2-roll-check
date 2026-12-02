// The gate every admin page, data and action route must pass, before any handler is chosen. Order: session (401),
// server side allow list of Bungie.net ids (403), fresh sign-in (403), verified second factor evidence (403). A Bungie
// sign-in says nothing about multi factor authentication, and a request header claiming it is not evidence: only a
// verified Cloudflare Access token counts (access.js). Without Access configured, nothing passes.
import { HttpError } from './util.js';
import { readSession } from './sessions.js';
import { audit } from './audit.js';
import { accessConfig, mfaEvidenceLabel } from './access.js';

export const isAdminPath = p => /(^|\/)admin(\/|$|\.)/i.test(decodeSafe(p).replace(/\/{2,}/g, '/'));
function decodeSafe(p){ try { return decodeURIComponent(p); } catch { return p; } }

export async function requireAdmin(deps, env, req){
  const s = await readSession(deps, env, req);
  if (!s) throw new HttpError(401, 'signin_required');
  const allow = String(env.ADMIN_BNET_IDS || '').split(',').map(x => x.trim()).filter(x => /^\d+$/.test(x));
  const deny = async code => { await audit(deps, env, 'admin_denied', s.bnet_id, code); throw new HttpError(403, code); };
  if (!allow.includes(s.bnet_id)) await deny('not_admin');
  if (!s.fresh) await deny('fresh_signin_required');
  // deps.verifyMfa checks signed evidence (access.js). Anything but true denies. This is the one, unweakened
  // decision point; mfaEvidenceLabel below is display only, computed after the fact, and never consulted here.
  if (await deps.verifyMfa(req, env, s) !== true) await deny(accessConfig(env) ? 'mfa_required' : 'mfa_unavailable');
  s.mfaEvidence = mfaEvidenceLabel(req.headers.get('Cf-Access-Jwt-Assertion'));
  return s;
}
