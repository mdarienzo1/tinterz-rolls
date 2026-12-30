# Tinterz Rolls: home-screen web app

A phone app for tracking rolls of tint and PPF. Techs scan a roll in, scan it when it is opened,
and scan it again when it is empty. It runs in the iPhone's browser and is added to the home screen,
so there is no App Store step.

It needs two free services: **Firebase** (the shared database and the sign-in) and a place to host
these files (**GitHub Pages** works, the same way as the AWF Glass Calculator).

## What is in this folder

| File | What it is |
|---|---|
| `index.html`, `app.js`, `style.css` | The app |
| `catalog.js` | The films and Llumar item numbers the app knows |
| `config.js` | **The one file you edit**: Firebase settings and who sees cost |
| `manifest.webmanifest`, `sw.js`, `icons/` | Home-screen icon and offline support |
| `vendor/` | The scanner and Firebase libraries |

## Setup, about 20 minutes

### 1. Create the Firebase project
1. Go to https://console.firebase.google.com and sign in with a Google account the business owns.
2. Choose **Create a project**. Name it `tinterz-rolls`. Google Analytics is not needed.

### 2. Turn on sign-in
1. In the left menu: **Build > Authentication > Get started**.
2. Choose **Email/Password**, turn on the first switch, and save.
3. Open the **Users** tab and choose **Add user** for each login. One login per shop is the simplest
   (for example `orlando@...`, `tampa@...`, `clearwater@...`), plus one for each manager.
   The activity log shows which login did each scan, so one login per tech gives a better log.

### 3. Create the database
1. In the left menu: **Build > Firestore Database > Create database**.
2. Pick a US location and **production mode**.
3. Open the **Rules** tab and paste in the rules block that lists the allowed login emails, then choose **Publish**.
   Only the emails listed there can read or change the inventory. Update the list when staff change.
   (The rules are kept out of this folder because the folder is public once hosted.)

### 4. Connect the app
1. Choose the gear icon, then **Project settings > General**. Under **Your apps**, choose the web icon (`</>`).
2. Give it the nickname `Tinterz Rolls` and register it. Hosting is not needed.
3. Firebase shows a `firebaseConfig` block. Copy the six values into `config.js`, replacing each `PASTE_...`.
4. Optional: in `config.js`, list the manager emails in `MANAGER_EMAILS` so only they see cost.

### 5. Put it online with GitHub Pages
1. Create a new GitHub repository, for example `tinterz-rolls`.
2. Upload every file and folder from this folder, keeping the folders as they are.
3. In the repository: **Settings > Pages**. Set the source to the `main` branch and save.
4. After a minute the app is at `https://YOUR-NAME.github.io/tinterz-rolls/`.
5. Back in Firebase: **Authentication > Settings > Authorized domains > Add domain**, and add `YOUR-NAME.github.io`.

Anyone who knows the address can load the page and read these files, but they see no inventory
without a login. That is why costs are not stored in these files.

### 6. Put it on each iPhone
1. Open the address in **Safari**.
2. Tap **Share**, then **Add to Home Screen**.
3. Open it from the new icon, sign in, and choose the shop.
4. Allow the camera when asked.

### 7. Load the starting prices
1. Sign in as a manager and open the **Cost** tab.
2. Open **Import a price list** and choose the price CSV (sent separately, not part of this folder).
3. To change one price later, type over it on the Cost tab. To load a new list, import a new CSV:
   item number in the first column, cost per roll in the last column.

## Printing labels
After receiving a roll, pick the label size (3 x 2 or 6 x 4 inches), then **Print labels** opens the iPhone
print screen with one page per roll. Load the printer with labels of the size you picked.
This needs an AirPrint printer on the same Wi-Fi. For a Bluetooth printer that prints through its own app,
use **Share or save as PDF** and send the PDF to that app.

## Updating the app later
Replace the changed files in the GitHub repository. Phones pick up the new version the next time
the app is opened with a connection. If a phone seems stuck on an old version, close the app fully and open it again.

## Good to know
- The camera reads the maker's two barcodes on Llumar boxes (item number, then lot and box) and the
  QR code on Tinterz labels. If the camera is refused, **take a photo instead** or type the code.
- Hiding cost with `MANAGER_EMAILS` hides it on screen. It is not a lock on the data itself.
- If the Wi-Fi drops, the app still opens and shows the last data it had. Scans made offline are sent when the connection returns.
