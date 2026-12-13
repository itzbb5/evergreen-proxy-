# Optional accounts and Discord perks

The app supports optional Discord sign-in and cloud game saves. Users who sign in can save their Evergreen settings, saved game links, Duck Clicker progress, and mini-game high scores to their account. Discord server perks stay unavailable until the Discord setup below is complete.

## 1. Set up Supabase

1. Create a Supabase project.
2. In the SQL editor, run [`supabase/schema.sql`](supabase/schema.sql). Row-level security restricts each account to its own save row.
3. In **Authentication → Providers**, enable Discord. Create a Discord application in the Discord Developer Portal, then enter its client ID and secret in Supabase.
4. Add Supabase's displayed Discord callback URL to the Discord application's OAuth2 redirect URLs. In Supabase's Discord provider settings, request `identify email guilds.join`.
5. In **Authentication → URL Configuration**, add the deployed Render site URL to the allowed redirect URLs.

## 2. Configure Discord role perks

1. Create the Evergreen Discord server and a role named **Big Branch**.
2. Add a bot to the same Discord application used for Supabase OAuth, then invite it to the server with permission to manage roles. Move the bot's role above **Big Branch** in the server's role list.
3. Keep the bot token private. Never put it in the website or commit it to the repository.
4. Create a permanent invite URL for the server.

Discord's `guilds.join` scope lets the app add the signed-in Discord user to the configured server. The server then assigns the **Big Branch** role. Users explicitly claim this perk from **Settings → Optional account**.

## 3. Add Render environment variables

Set these on the Render web service and redeploy:

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_ANON_KEY` | Supabase publishable/anon key |
| `DISCORD_BOT_TOKEN` | Discord bot token (secret) |
| `DISCORD_GUILD_ID` | Evergreen Discord server ID |
| `DISCORD_BIG_BRANCH_ROLE_ID` | Big Branch role ID |
| `DISCORD_INVITE_URL` | Permanent Evergreen server invite |

The browser only receives the Supabase URL and public anon key. The server keeps the Discord bot token private. Until all Discord variables are configured, users can sign in and sync saves, but the role-claim control remains hidden.
