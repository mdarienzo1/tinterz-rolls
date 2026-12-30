/* Settings for this copy of the Tinterz roll tracker. See README.md.

   1. Paste the Firebase web app settings between the braces below. They come from the Firebase
      console: Project settings > General > Your apps > Web app > "Config".
      These values are not secret. Access is controlled by sign-in and the database rules. */
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAqSO22ZUdlX8XHnQwczLWvkadwYBvoHJs',
  authDomain: 'tinterz-inventory.firebaseapp.com',
  projectId: 'tinterz-inventory',
  storageBucket: 'tinterz-inventory.firebasestorage.app',
  messagingSenderId: '1095748507056',
  appId: '1:1095748507056:web:9c740573a959502f333275',
};

/* 2. Who sees cost. Leave empty and everyone who signs in sees the Cost tab and roll costs.
      List emails and only those people see them, for example:
      const MANAGER_EMAILS = ['matt@example.com', 'office@example.com']; */
const MANAGER_EMAILS = [];
