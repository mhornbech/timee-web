# Timee

Offline web app (PWA) version of the old iPhone time tracker, with the original graphics. All data stays in IndexedDB on the device; there is no server.

## Development

Requires Node.js 20.19+ or 22.12+.

```bash
npm install
npm run dev        # http://localhost:5173, also on the local network
npm test           # unit tests
npm run build      # production build in dist/
```

## End-to-end test

Drives every feature by touch in Chromium and WebKit (the iPhone's engine). Start the app first.

```bash
npx playwright install chromium webkit   # once
npm run test:e2e
npm run test:e2e -- --url=http://localhost:4173/ --shots=shots --only=webkit
```

## Hosting on Cloudflare

Build command `npm run build`, output directory `dist`. No environment variables. The app must be at the root of its domain.
Data belongs to the address: it does not follow along if the app moves to another domain, so export first.
