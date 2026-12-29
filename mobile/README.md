# Stoke Mobile (Expo)

The Android/iOS app opens the Stoke website in a native WebView. Calendar,
study, review and focus features run on the website. The app uses the
published site from `app.json` unless a preview URL is set.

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
