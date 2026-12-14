# Owner sign-in · 2.4C development

Flask supports one owner. Do not use this build for public registration or
point a development instance at production data. The server scopes records and backups to the verified owner. Browser
offline entries and preferences still assume a single owner. See the [migration guide](MIGRATION.md). Never change the owner UID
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
session expires at the earlier of token expiry and one hour. This phase has
no server-side session revocation. A password reset or account disable
may leave an existing app session usable until expiry. Per-device revocation
and multi-user browser isolation are separate follow-up work.

## Security Center

In Firebase mode, open **Settings → Account**. This pane shows
the verified email, sign-in method and current session times. Password & security
lets the owner link Google or set a password of at least 12 characters.
Both changes sign out the current browser. Passwords go directly to Firebase.
Other signed sessions remain valid until expiry.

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
