# Owner sign-in · 2.4.1 development

Flask supports one owner. Do not use this build for public registration or
point a development instance at production data. The server scopes records and backups to the verified owner. Offline entries use an
account-specific public key and sync only after the server verifies the ledger.
Theme, profile and amount visibility follow the owner. Browser trust stays device-specific. See the [migration guide](MIGRATION.md). Never change the owner UID
on an existing ledger to give someone else access.

## Run against an empty development database

Enable Google and Email/Password in Firebase Authentication. Add localhost
under Authentication → Settings → Authorized domains. Provision the owner
with email/password in Firebase Console. Store these settings locally in
the ignored file `.env.firebase` or inject environment variables.

- FIREBASE_PROJECT_ID
- FIREBASE_AUTH_DOMAIN (the project's default PROJECT_ID.firebaseapp.com)
- FIREBASE_API_KEY
- FIREBASE_APP_ID
- FIREBASE_OWNER_UID (server only, copied from the owner's Users row)

No service account key is needed. Keep credentials and ID tokens out of
source control, chat and logs. From the repository root with the Python
environment activated, run the following on your own machine.

```sh
python -m pip install -r requirements.txt
APP_ENV=development AUTH_MODE=firebase DATABASE_URL=sqlite:///:memory: \
SECRET_KEY="$(python -c 'import secrets; print(secrets.token_hex(32))')" \
python -m flask --app app --env-file .env.firebase run --host localhost --port 5240
```

Visit http://localhost:5240/login. This instance forgets records and sessions
on restart. Flask's CLI reads the env file. For other launchers, explicitly
inject the five variables and AUTH_MODE=firebase. The existing password mode
remains the default for v2.3 compatibility. Missing Firebase settings in
Firebase mode stop startup. The legacy password cannot sign in in this mode.

## Verify before deployment

1. Use email/password first. If prompted, request verification and follow
   the Firebase email, then sign in again. Choose Link Google account and
   select only your own Google account. Link it from this signed-in flow
   before trying Google separately. Confirm both providers share the original
   UID under Firebase Authentication → Users.
2. Sign out, then use Continue with Google. Verify the same test ledger opens.
   Test recovery by entering your email and selecting Forgot password.
3. Confirm an unrelated Firebase account gets no ledger access. Firebase
   may create an identity for a first Google login. The server grants access
   only to the configured verified owner. Do not treat this as disabling
   identity creation at the Firebase project level.
4. Confirm that logout returns to sign-in, anonymous API calls return 401,
   and sensitive pages have no-store responses. Test popup behavior on
   your laptop and phone. Ensure the deployment host can reach Google's
   public Secure Token JWKS endpoint. Add the exact deployment hostname
   to Firebase Authorized domains before deploying.

The browser uses in-memory Firebase state. Flask verifies a fresh RS256 ID
token against Google's signing keys, issuer, audience, provider, email
verification and owner UID, then rotates CSRF state. The signed browser
session expires at the earlier of token expiry and one hour. Every protected request checks a server-side session record.
Old cookies from earlier builds require a fresh login. The three new
security tables are created on startup and excluded from financial backups.
External Firebase password resets and provider-side account changes are
not monitored. Use the app to revoke sessions as well.

## Security Center

In Firebase mode, open **Settings → Account**. This pane shows
the verified email, sign-in method and current session times. Password & security
lets the owner link Google or set a password of at least 12 characters.
Passwords go directly to Firebase. After either change the client reports
success to the server, which ends all tracker sessions and clears remembered
browsers. The activity entry is a client report, not an independent Firebase
audit. Network interruption before the report can prevent revocation.

### App lock, sessions and activity

- Auto-lock defaults to five minutes. Choose one, five, fifteen or thirty
  minutes, or Never. The one-hour absolute limit still applies. Activity
  updates the server at most every ten seconds. Manual and background locks
  hide the page and end the app session. Offline locking can only hide it
  locally until the server is reachable or the session expires.
- Background locking is optional. Switching tabs or opening another app
  may also interrupt a Google authentication popup. Unlock by signing in
  again. Submit pending drafts before locking.
- Enable balance hiding for new sign-ins on this browser. This masks amounts
  visually. Browser storage and offline entries remain single-owner.
- Devices are browser sessions, labeled using the browser user agent.
  A verified owner can end one or all other sessions. Protected requests
  are rejected after revocation. Visible idle pages poll every 45 seconds
  and check again when brought to the foreground.
- Remember a browser for 30 days with an HTTP-only random cookie. Only a
  hash is stored in the database. Recognition does not extend access or
  skip identity checks. Forgetting a browser removes recognition only.
- Security activity shows up to 30 recent events for the last 30 days.
  Older events and expired records are cleaned up at the next login.

Data & sync offers monthly and full CSV exports, JSON backups and ledger restore.
The browser prompts for each action. The server requires a signed-in
owner session plus a matching verified Firebase bearer token with a sign-in
time within 90 seconds. Tokens can be reused within that window. Never log
Authorization headers. The legacy password-only mode does not use these
Firebase controls.

For a safe check, use a disposable test account with synthetic records.
Verify that opening /api/backup directly returns 403, cancel a confirmation,
then export a month and download a backup. Check that mismatched passwords
are rejected. Test actual password changes only on the disposable account.

## Rebuild the bundled SDK

Run in tools/firebase with Node and npm. Only the bundle is needed at runtime.
The Firebase JS SDK is distributed under Apache 2.0. Its bundled license and
notices are retained in app/static/vendor.

```sh
npm ci
npm run build
```
