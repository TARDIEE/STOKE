# Stoke Mobile (Expo)

The Android/iOS app opens the Stoke website in a native WebView. Calendar,
study, review and focus features run on the website. The app uses the
published site from `app.json` unless a preview URL is set.

## Open this branch in Expo Go

From the repository root, run:

```sh
npm run expo:phone
```

The launcher installs missing dependencies, starts the website and Expo, and
prints the QR code. On Android, open Expo Go and scan it while your phone and PC
are on the same private Wi-Fi. Keep the terminal open. Only allow Windows
Firewall access on private networks you trust.

If your PC has several network adapters and the URL shown is not its Wi-Fi
address, run `npm run expo:phone -- --ip YOUR_WIFI_IPV4` with the IPv4 address
shown by `ipconfig`. You can also select free ports with `--web-port` and
`--metro-port`.

## Try the mobile shell against the published site

From this directory, run:

```sh
npm ci
npx expo start --lan
```

On Android, open Expo Go and scan the QR code. Use the same Wi-Fi network as
the computer running Expo.

## Try unreleased web changes on a phone

1. From the repository root, install the web dependencies and run the web app
   with `npm run dev -- --hostname 0.0.0.0`.
2. Find the computer’s LAN IPv4 address. Open `http://YOUR_LAN_IP:3000` in the
   phone browser to confirm the phone can reach it.
3. Set `EXPO_PUBLIC_STOKE_URL` to that URL, then start Expo from this directory.

   PowerShell:

   ```powershell
   $env:EXPO_PUBLIC_STOKE_URL = "http://YOUR_LAN_IP:3000"
   npx expo start --lan
   ```

   macOS/Linux:

   ```sh
   EXPO_PUBLIC_STOKE_URL=http://YOUR_LAN_IP:3000 npx expo start --lan
   ```

An Expo tunnel forwards the development bundle only. If the mobile app is
pointing at a separate web preview, the phone must be able to reach that URL too.


## Android screen pinning

The installed Android build offers **Pin screen on Android** in the active Focus
room. The student confirms inside STOKE and in Android's pinning prompt. STOKE
releases the pin it requested when the timer ends or the student ends the
session. Android's manual unpin gesture stays available. This doesn't use
accessibility, device administrator, or managed kiosk permissions.

Expo Go and the web preview still work without the pinning button. For a native
Android preview, from this directory:

```sh
npm ci
npx expo prebuild --platform android
npx expo run:android
```

Set `EXPO_PUBLIC_STOKE_URL` to the intended STOKE web preview before bundling.
For a LAN URL the phone has to be on the same trusted network as the web
server. Production builds should use HTTPS.
