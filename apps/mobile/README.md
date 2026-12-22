# @aka-lozi/mobile

Expo React Native (TypeScript, Android-first) mobile application for **AKA LOZI Business Hub**.

## Setup

1. Install dependencies:
   ```powershell
   cd C:\Users\User\Desktop\aka-lozi\aka-lozi-business-hub\apps\mobile
   npm.cmd install
   ```
2. Copy `.env.example` to `.env.local` and set `EXPO_PUBLIC_API_BASE_URL` (e.g., `http://10.0.2.2:3000` for Android Emulator).
3. Run static checks:
   ```powershell
   npx tsc --noEmit
   npm.cmd run lint
   npx expo config --type public
   ```
4. Start Expo for Android:
   ```powershell
   npm.cmd run android
   ```
