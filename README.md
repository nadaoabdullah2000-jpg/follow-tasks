# Follow Tasks

A small weekly workspace for one team member and their manager. It uses Firebase Authentication and Cloud Firestore, with a static PWA shell hosted over HTTPS. There are no npm runtime dependencies, paid server functions, or push-notification services.

## What it does

- Separate employee and manager sign-ins; accounts are created by the workspace owner, not through public registration.
- Weekly tasks with priority, deadline, status, progress notes, and manager feedback or approval.
- Managers can permanently delete any comment after confirmation; task and week records remain.
- Live task and comment updates, plus an in-app inbox with stored unread notices.
- Weekly history and explicit carry-forward. Previous task records are never deleted.
- Responsive installable web app with an offline-cached interface. Editing and syncing still require a network connection.

Notifications appear in the app while it is open and remain unread in the inbox until opened. There are no lock-screen or background push alerts; those require a trusted server sender, which is intentionally excluded to keep this on Firebase's no-cost Spark plan.

## Firebase setup

1. Create a Firebase project and keep it on the **Spark** plan. Enable **Authentication → Email/Password** and create one account for each person.
2. Create a **Cloud Firestore** database and register a Web app in Project settings. This project’s Web configuration is already in `firebase-config.js`; browser configuration values are public, but never put passwords or service-account credentials in this file.
3. In Authentication, copy each account's UID. In Firestore, create a `members/{uid}` document for each account:

   ```json
   { "displayName": "Alex", "role": "employee" }
   ```

   ```json
   { "displayName": "Sam", "role": "manager" }
   ```

   The document ID must be the matching Auth UID. Set each role exactly to `employee` or `manager`. The app cannot create or change member roles.
4. Install and sign in to the Firebase CLI, then publish the included rules from this directory. The rules for this project are already published; to redeploy them:

   ```sh
   firebase login
   firebase deploy --only firestore:rules --project spark-c7a47
   ```

5. Add `nadaoabdullah2000-jpg.github.io` to **Authentication → Settings → Authorized domains** (without `https://` or the repository path). Add `localhost` too if testing locally.
6. Serve the app from an HTTPS static host. GitHub Pages works; service workers and phone installation do not work from a `file://` URL. Open the hosted URL on your phone and choose **Install app** in Chrome/Android, or **Add to Home Screen** from Safari on iPhone.

The app only listens to and writes the small set of task, comment, member, and notification documents needed for these two accounts. Firebase Spark has usage quotas; if a quota is reached, affected Firebase operations can pause until usage resets or the plan changes. The app does not enable billing or use Cloud Functions.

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

The unit tests cover weekly date handling, summaries, sorting, and carry-forward behavior. Live checks verified employee and manager sign-in, task creation, status updates, manager visibility, and feedback notifications. Completed-task approval and live carry-forward remain unverified.
