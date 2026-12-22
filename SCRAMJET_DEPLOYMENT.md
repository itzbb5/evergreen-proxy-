# Optional Scramjet proxy

Evergreen's built-in proxy remains the default. Scramjet runs as a separate Node service because its Wisp transport requires WebSocket upgrade handling, which the current Cloudflare Worker does not provide.

## Deploy the Scramjet service

Create a separate Node web service from this repository. On Render, choose **New → Blueprint** and select this repository; `render.yaml` defines an `evergreen-scramjet` web service:

- Plan: Free
- Build command: `npm ci`
- Start command: `npm run start:scramjet`
- Health check: `/health`

After it deploys, copy its HTTPS `onrender.com` URL. In the Evergreen site, open **Settings**, choose **Scramjet**, and paste that URL into **Scramjet service URL**. Keep the Cloudflare Worker as the main Evergreen service; this Render service only hosts Scramjet.

The service downloads Scramjet's browser runtime packages during startup. Allow outbound HTTPS to the npm registry and jsDelivr. The host must support WebSocket upgrades and HTTPS.

The service is publicly reachable by default and acts as a web proxy. Protect it with your hosting provider's access controls or rate limits if you do not want others using it and consuming your bandwidth.

## Select it in Evergreen

1. Open **Settings → Proxy engine** and choose **Scramjet**.
2. Enter the HTTPS URL of the deployed Scramjet service and save.
3. Use Home's search bar or proxy address bar as usual. Choose **Evergreen (built-in)** to switch back.

The setting is stored with Evergreen's local settings and syncs through the existing optional cloud-save feature when signed in. Scramjet uses its own browser frame, so its navigation controls appear inside the page.

## License

Scramjet and its bootstrap packages are licensed under **AGPL-3.0-only**. Review the license and source-disclosure obligations for your deployment before enabling the service. Upstream project: <https://github.com/MercuryWorkshop/scramjet>.
