# Follow Tasks

A small weekly workspace for one team member and their manager. It uses Firebase Authentication and Cloud Firestore, with a static PWA shell hosted over HTTPS and a Firebase Cloud Function for manager phone alerts.

## What it does

- Separate employee and manager sign-ins; accounts are created by the workspace owner, not through public registration.
- Weekly tasks with priority, deadline, status, progress notes, and manager feedback or approval.
- Managers can permanently delete any comment after confirmation; task and week records remain.
- Live task and comment updates, plus an in-app inbox with stored unread notices.
- Managers can opt in to phone push alerts when a new task is added.
- Weekly history and explicit carry-forward. Previous task records are never deleted.
- Responsive installable web app with an offline-cached interface. Editing and syncing still require a network connection.

In-app notices remain unread in the inbox until opened. Background phone alerts use Firebase Cloud Messaging (FCM) and a trusted Cloud Function. FCM is no-cost; Cloud Functions require the Blaze plan and include no-cost monthly quotas, but a billing account is still required and usage beyond free allowances or related storage can incur charges.

## Firebase setup

1. Enable **Authentication → Email/Password** and create one account for each person. To deploy phone push, switch the project to the **Blaze** plan and attach a billing account. Consider setting budget alerts; they notify you but are not a hard spending cap.
2. Create a **Cloud Firestore** database and register a Web app in Project settings. The Web configuration is in `firebase-config.js`; browser configuration values and the Web Push VAPID public key are public, but never put passwords or service-account credentials in this file.
3. In Authentication, copy each account's UID. In Firestore, create a `members/{uid}` document for each account:

   ```json
   { "displayName": "Alex", "role": "employee" }
   ```

   ```json
   { "displayName": "Sam", "role": "manager" }
   ```

   The document ID must be the matching Auth UID. Set each role exactly to `employee` or `manager`. The app cannot create or change member roles.
4. In **Project settings → Cloud Messaging → Web Push certificates**, generate a key pair and copy the public key into `vapidKey` in `firebase-config.js`.
5. Install and sign in to the Firebase CLI, then publish the included rules and function from this directory:

   ```sh
   firebase login
   firebase deploy --only firestore:rules,functions --project spark-c7a47
   ```

6. Add `nadaoabdullah2000-jpg.github.io` to **Authentication → Settings → Authorized domains** (without `https://` or the repository path). Add `localhost` too if testing locally.
7. Open the hosted URL on the manager's phone, sign in, open **Notifications**, select **Enable on this phone**, and allow notifications. On iPhone/iPad, use iOS/iPadOS 16.4 or newer and add the app to the Home Screen first.

The Cloud Function only runs when a task is created, looks up registered manager devices, and sends a data-only FCM message. It does not expose server credentials to the browser. Review current [Firebase pricing](https://firebase.google.com/pricing) and [Cloud Functions quotas](https://firebase.google.com/docs/functions/quotas); free quotas are subject to change and do not remove the Blaze billing-account requirement.

## Run locally

From this directory, run a static web server:

```sh
python -m http.server 8000
```

Open `http://localhost:8000`. Localhost is treated as a secure context by modern browsers, so the service worker can be tested there. Firebase configuration and the two member records are still required to sign in.

## Checks

```sh
npm test
node --check app.js
node --check service-worker.js
```

The unit tests cover weekly date handling, summaries, sorting, and carry-forward behavior. Live checks verified employee and manager sign-in, task creation, status updates, manager visibility, and feedback notifications. Phone push requires an enabled Blaze billing account, a configured VAPID public key, and the manager's permission on their phone.
