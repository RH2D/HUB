/**
 * RH3D Hub: shared sign-in check for every tool's Apps Script backend.
 * Version 1.0 (2026-12-01)
 *
 * Put this file, unchanged, into each tool's Apps Script project next to that tool's Code.gs.
 * To update it later, paste the new version over it in every project and deploy a new version.
 * Never edit it per tool: everything tool-specific lives in Code.gs and in Script Properties.
 *
 * How it works
 *   The hub page signs you in with Google ("Sign in with Google") and sends the Google ID token
 *   with every request. This file checks that token on the server, with Google, before any
 *   tool function runs. It never trusts an email address the page sends.
 *
 *   A request is let in only if ALL of these hold:
 *     - Google's tokeninfo service confirms the token (this checks Google's signature),
 *     - aud is your OAuth client ID (so a token made for another website is refused),
 *     - iss is accounts.google.com,
 *     - exp is in the future (tokens live about 1 hour),
 *     - email_verified is true,
 *     - the email is in ALLOWED_EMAILS.
 *   Otherwise the request gets { ok: false, code: 'AUTH' } and no data. (AUTH_SETUP means this
 *   backend's Script Properties are missing; AUTH_RETRY means Google could not be reached.)
 *
 * Settings (Apps Script editor > Project Settings > Script Properties)
 *   OAUTH_CLIENT_ID   the Web client ID from Google Cloud, ends in .apps.googleusercontent.com
 *   ALLOWED_EMAILS    the Google accounts allowed in, separated by commas
 *
 * Run checkAuthSetup() from the editor to see whether both are set.
 */

var AUTH_VERSION = '1.0';
var AUTH_ISSUERS_ = ['accounts.google.com', 'https://accounts.google.com'];
var AUTH_MAX_BODY_ = 2 * 1024 * 1024;   // refuse request bodies over 2 MB

/** Thrown when a request is not allowed in. The message is safe to show on the page. */
function AuthError_(msg, code) { this.message = msg; this.name = 'AuthError'; this.code = code || 'AUTH'; }

function authConfig_() {
  var p = PropertiesService.getScriptProperties();
  var clientId = String(p.getProperty('OAUTH_CLIENT_ID') || '').trim();
  var emails = String(p.getProperty('ALLOWED_EMAILS') || '').split(/[\s,;]+/)
    .map(function (s) { return s.trim().toLowerCase(); }).filter(String);
  return { clientId: clientId, emails: emails };
}

/** Run from the editor: shows whether sign-in is set up for this project. */
function checkAuthSetup() {
  var c = authConfig_();
  Logger.log('Auth.gs version ' + AUTH_VERSION);
  Logger.log('OAUTH_CLIENT_ID: ' + (/\.apps\.googleusercontent\.com$/.test(c.clientId) ? 'set (' + c.clientId + ')' : 'MISSING or wrong. It should end in .apps.googleusercontent.com'));
  Logger.log('ALLOWED_EMAILS: ' + (c.emails.length ? c.emails.length + ' account(s): ' + c.emails.join(', ') : 'MISSING. Nobody can sign in.'));
  // Touch UrlFetchApp so the editor asks for the "connect to an external service" permission now.
  UrlFetchApp.getRequest('https://oauth2.googleapis.com/tokeninfo');
}

/** base64url → string, or null. */
function authB64_(part) {
  try {
    var s = String(part).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return Utilities.newBlob(Utilities.base64Decode(s)).getDataAsString('UTF-8');
  } catch (e) { return null; }
}

function authHash_(token) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8);
  return d.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

/** Checks the claims, whether they came from the token itself (pre-check) or from Google (final check). */
function authClaims_(c, cfg, nowSec) {
  if (!c || typeof c !== 'object') throw new AuthError_('Sign-in token is not valid.');
  if (String(c.aud) !== cfg.clientId) throw new AuthError_('Sign-in token is for a different app.');
  if (AUTH_ISSUERS_.indexOf(String(c.iss)) < 0) throw new AuthError_('Sign-in token is not from Google.');
  var exp = Number(c.exp);
  if (!(exp > nowSec)) throw new AuthError_('Sign-in expired. Sign in again.');
  if (!(c.email_verified === true || c.email_verified === 'true')) throw new AuthError_('This Google account has no verified email.');
  var email = String(c.email || '').toLowerCase();
  if (!email || cfg.emails.indexOf(email) < 0) throw new AuthError_('This Google account is not allowed. Sign in with your own account.');
  return { email: email, sub: String(c.sub || ''), exp: exp };
}

/**
 * Verifies a Google ID token and returns { email, sub, exp }, or throws AuthError_.
 * Google's tokeninfo answer is cached (by a hash of the token, never the token itself)
 * until the token expires, so most requests need no extra call to Google.
 */
function verifyIdToken_(token) {
  var cfg = authConfig_();
  if (!/\.apps\.googleusercontent\.com$/.test(cfg.clientId) || !cfg.emails.length) {
    throw new AuthError_('Sign-in is not set up on this backend yet. Add OAUTH_CLIENT_ID and ALLOWED_EMAILS in its Script Properties.', 'AUTH_SETUP');
  }
  if (typeof token !== 'string' || token.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    throw new AuthError_('Not signed in.');
  }
  var nowSec = Math.floor(Date.now() / 1000);

  // 1. Cheap pre-check on the unverified claims, so junk is turned away without calling Google.
  //    This decides nothing on its own: only Google's answer in step 3 lets a request in.
  var raw = authB64_(token.split('.')[1]), pre = null;
  try { pre = JSON.parse(raw); } catch (e) { /* handled below */ }
  authClaims_(pre, cfg, nowSec);

  // 2. Seen this exact token already, and Google confirmed it?
  var cache = CacheService.getScriptCache(), ck = 'idt_' + authHash_(token);
  var hit = cache.get(ck);
  if (hit) {
    var c0 = JSON.parse(hit);
    return authClaims_(c0, cfg, nowSec); // re-checked, so removing an email takes effect at once
  }

  // 3. Ask Google. tokeninfo checks the signature and expiry and returns the claims.
  var res;
  try {
    res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
                            { muteHttpExceptions: true, followRedirects: false });
  } catch (e) {
    throw new AuthError_('Could not reach Google to check your sign-in. Try again.', 'AUTH_RETRY');
  }
  if (res.getResponseCode() !== 200) throw new AuthError_('Sign-in token is not valid. Sign in again.');
  var info;
  try { info = JSON.parse(res.getContentText()); } catch (e) { throw new AuthError_('Sign-in token is not valid.'); }
  var who = authClaims_(info, cfg, nowSec);

  var ttl = Math.min(21600, who.exp - nowSec);
  if (ttl > 5) {
    cache.put(ck, JSON.stringify({ aud: info.aud, iss: info.iss, exp: who.exp, email: info.email,
                                   email_verified: info.email_verified, sub: info.sub }), ttl);
  }
  return who;
}

var HUB_USER_ = null;
/** The signed-in user ({ email, sub }) during a hub request, or null (editor, triggers, display key). */
function hubUser_() { return HUB_USER_; }

function authJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * The whole POST handler for a tool. In Code.gs:  function doPost(e) { return hubPost_(e, API); }
 * The page sends { idToken, fn, args }. `api` maps function names to the tool's functions.
 * Each function gets exactly the args the page sent. hubUser_() returns who is signed in.
 */
function hubPost_(e, api) {
  var body;
  try {
    var text = e && e.postData && e.postData.contents;
    if (!text || text.length > AUTH_MAX_BODY_) throw 0;
    body = JSON.parse(text);
    if (!body || typeof body !== 'object') throw 0;
  } catch (x) {
    return authJson_({ ok: false, error: 'Bad request.' });
  }
  var who;
  try {
    who = verifyIdToken_(body.idToken);
  } catch (x) {
    if (x instanceof AuthError_) {
      console.warn('Refused request: ' + x.message);
      return authJson_({ ok: false, code: x.code, error: x.message });
    }
    console.error(x);
    return authJson_({ ok: false, code: 'AUTH', error: 'Sign-in check failed.' });
  }
  var fn = String(body.fn || '');
  // Built in for every tool: the hub uses it to show whether a tool's backend is set up and lets you in.
  if (fn === 'hubPing') return authJson_({ ok: true, result: { email: who.email, auth: AUTH_VERSION } });
  if (!Object.prototype.hasOwnProperty.call(api, fn) || typeof api[fn] !== 'function') {
    return authJson_({ ok: false, error: 'Unknown action.' });
  }
  var args = Array.isArray(body.args) ? body.args.slice(0, 20) : [];
  try {
    HUB_USER_ = who;
    return authJson_({ ok: true, result: api[fn].apply(null, args) });
  } catch (x) {
    return authJson_({ ok: false, error: (x && x.message) || String(x) });
  }
}
