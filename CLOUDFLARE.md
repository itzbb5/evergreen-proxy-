# Deploy Evergreen to Cloudflare Workers

The Cloudflare Worker serves the existing `evergreen-proxy/public` site and handles its API and proxy routes. The existing Express server remains available for Render.

## Deploy from the repository root

1. Install dependencies with `npm install`.
2. Authenticate with Cloudflare using `npx wrangler login`.
3. Configure the Supabase values and Discord bot token as Worker secrets:

   ```sh
   npx wrangler secret put SUPABASE_URL
   npx wrangler secret put SUPABASE_ANON_KEY
   npx wrangler secret put DISCORD_BOT_TOKEN
   ```

   Set `DISCORD_GUILD_ID`, `DISCORD_BRANCHES_ROLE_ID`, and `DISCORD_INVITE_URL` as Worker variables only if overriding the defaults. The Discord bot token must remain a secret.

4. Deploy with `npm run deploy:cloudflare`. For local preview, use `npm run dev:cloudflare`.

The Worker URL is printed by Wrangler after deployment. Add that URL to Supabase's allowed redirect URLs and configure a custom domain under **Workers & Pages → evergreen → Settings → Domains & Routes** if desired.

The proxy denies private and local IP literals/hostnames. Cloudflare Workers do not expose Node's DNS lookup API, so DNS resolution is handled by the Workers runtime rather than checked by the app. Add Cloudflare rate-limiting rules for `/service/*` and `/api/discord/claim` in the dashboard for account-wide limits across Worker isolates.

The proxy rewrites page assets and common `fetch`/XHR requests, supports GET/HEAD and bounded POST requests, and preserves byte-range responses. Individual YouTube video links use YouTube's privacy-enhanced embed; playback still requires the viewer's network to allow YouTube. The full YouTube homepage and other highly interactive sites may remain partially incompatible.
