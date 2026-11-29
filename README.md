# TAXA Group Events

Create an event in the staff workspace and use **Copy registration link** to share its attendee form. Submitted records appear under **Registrations**. Use **Refresh** to load new submissions.

Send the payment QR or bank account details through your usual email or messaging channel. Record when instructions were sent. After confirming payment, enter a reference or confirmation note and approve the registration. Download the attendee badge as a PNG and send it to the attendee.

At the event, select the correct event, scan the badge or enter its printed code, compare the name and photo, and select **Mark attendance**. The application rejects duplicate check-ins. Camera access requires browser permission.

## Build and verify

Requires Node.js 24 for the SQLite smoke test.

    npm ci
    npm run build
    npm run validate
    node scripts/smoke.mjs

Cloudflare Worker deployment uses the D1 binding in the Sites manifest, the migration in drizzle/, and the secret STAFF_ACCESS_KEY. A fresh deployment starts with an empty event list.
