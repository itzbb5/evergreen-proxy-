# Scramjet proxy

Evergreen's Settings can embed the public Scramjet demo at `https://scramjet.mercurywork.shop/`. Select **Scramjet (public demo)** under **Settings → Proxy engine**; no separate deployment or URL is needed. Enter sites in Scramjet's own search box inside the frame: the hosted demo does not support prefilled destination links from Evergreen. The proxy panel also provides **Open Scramjet directly** in case the demo disallows iframe embedding.

The public demo is operated by a third party. Your browsing requests are handled by that service; avoid entering passwords or sensitive information. For self-hosting instead:

## Optional self-hosted service

Create a separate Node web service from this repository. On Render, choose **New → Blueprint** and select this repository; `render.yaml` defines an `evergreen-scramjet` web service:

- Plan: Free
- Build command: `npm ci`
- Start command: `npm run start:scramjet`
- Health check: `/health`

This self-hosted service runs independently; the Evergreen selector currently embeds the public demo.

The service downloads Scramjet's browser runtime packages during startup. Allow outbound HTTPS to the npm registry and jsDelivr. The host must support WebSocket upgrades and HTTPS.

The service is publicly reachable by default and acts as a web proxy. Protect it with your hosting provider's access controls or rate limits if you do not want others using it and consuming your bandwidth.

## Select it in Evergreen

1. Open **Settings → Proxy engine** and choose **Scramjet**.
2. Enter the HTTPS URL of the deployed Scramjet service and save.
3. Use Home's search bar or proxy address bar as usual. Choose **Evergreen (built-in)** to switch back.

The setting is stored with Evergreen's local settings and syncs through the existing optional cloud-save feature when signed in. Scramjet uses its own browser frame, so its navigation controls appear inside the page.

## License

Scramjet and its bootstrap packages are licensed under **AGPL-3.0-only**. Review the license and source-disclosure obligations for your deployment before enabling the service. Upstream project: <https://github.com/MercuryWorkshop/scramjet>.
