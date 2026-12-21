# Fix Google login: Unable to exchange external code

You reach the deployed app again, but login fails. That means **Supabase cannot talk to Google** with the Client ID/Secret you saved (almost always `invalid_client` / wrong secret).

## Do this now (works for most people)

### 1. Reset the Google Client Secret

1. Open [Google Cloud Credentials](https://console.cloud.google.com/apis/credentials)
2. Open the **Web application** OAuth client (ID should start with `833921049517-...`)
3. Confirm:
   - **Authorized JavaScript origins**
     - `https://lantaw-us.vercel.app`
     - `http://localhost` (optional for local)
   - **Authorized redirect URIs** — must be exactly:
     ```
     https://xzsynwcpzljzgaghetem.supabase.co/auth/v1/callback
     ```
     (Do **not** put `lantaw-us.vercel.app` here — that belongs in origins only.)
4. Click **Reset secret** / **Add secret** → copy the **new** Client Secret (`GOCSPX-...`)

### 2. Paste into Supabase

1. Open [Google provider](https://supabase.com/dashboard/project/xzsynwcpzljzgaghetem/auth/providers)
2. Enable **Google**
3. Paste the **same** Client ID + the **new** Client Secret
4. Save

### 3. Confirm Site URL (local + Netlify)

Google can create the user in Supabase while the **app** still lands on `/login` if the redirect URL / PKCE origin doesn’t match. The app now redirects back to **whatever origin you started from**.

[URL Configuration](https://supabase.com/dashboard/project/xzsynwcpzljzgaghetem/auth/url-configuration)

Add **all** of these under **Redirect URLs** (keep them listed even when Site URL is one of them):
- `http://localhost/movie/**`
- `http://localhost/movie/`
- `http://localhost/movie/?recovery=1`
- `https://lantaw-us.vercel.app/**`
- `https://lantaw-us.vercel.app/`
- `https://lantaw-us.vercel.app/?recovery=1`

Password reset emails use `?recovery=1` then land on `#/reset-password`. Enable **Email** provider templates → **Reset password** if you customize copy.

**Site URL:** `https://lantaw-us.vercel.app` (or `http://localhost/movie/` for XAMPP).

Open the app at the **same** host you allowlisted (don’t start on `127.0.0.1` if only `localhost` is listed).

### 4. Test

Hard refresh → Continue with Google → you should land on home (`#/`), not login.
If login still shows, read the red error on the page (it explains redirect / session handoff failures).

## Check logs if it still fails

Supabase → **Logs** → **Auth** — look for `invalid_client` / `Unauthorized`. That confirms the secret/ID pair is wrong.

## Friends / Chat / Watch together

Run these in Supabase → SQL Editor:

- `supabase/migrations/202603260003_friends_chat_watch.sql`
- `supabase/migrations/202603260005_friends_realtime.sql` (live requests / chat / invites)
- `supabase/migrations/202603260006_watch_party_chat.sql` (room chat while watching)
- `supabase/migrations/202603260007_watch_party_playback.sql` (shared Play / Pause sync)
- `supabase/migrations/202603260008_watch_party_delete.sql` (remove invites from the list)
- `supabase/migrations/202603260009_profile_avatars.sql` (Me page profile photo uploads)
- `supabase/migrations/202603260011_friend_message_edit_react.sql` (chat edit + emoji reactions)
- `supabase/migrations/202603300013_community_posts.sql` (Community posts, bug reports, photos, replies)
- `supabase/migrations/202603300014_community_reactions_edit.sql` (Community reactions and edit)
- `supabase/migrations/202603300015_community_comment_threads.sql` (Reply to comments and react to comments)

Or enable Realtime in **Database → Publications → supabase_realtime** for:
`friendships`, `friend_messages`, `watch_parties`, `watch_party_messages`.

### Watch together flow
1. Friends → Watch → pick friend + title → Send invite  
   → both open dedicated room `#/watch-party/<id>`
2. Guest taps **Accept**
3. **Host** taps **Play** (guest does nothing — player follows the host)
4. Host can **Pause** / **Sync** / change TV episode; guest only chats
5. Mic / Video are Coming soon

## Login IP monitor

Run this SQL in Supabase → SQL Editor (required once; table stays empty until it exists):

- `supabase/migrations/202603260004_login_ip_monitor.sql`

Table: `public.login_events` (`user_id`, `email`, `ip_address`, `user_agent`, `logged_in_at`, `login_date`).

The app inserts a row on each real sign-in (email password + Google). Refreshing an already-signed-in session does **not** add a row. Check **Table Editor → login_events** after signing out and back in. If inserts fail, open the browser console for `login_events insert failed`.

## Delete own account

Run this SQL so Me → Delete account works:

- `supabase/migrations/202603260010_delete_own_account.sql`

Creates `public.delete_own_account()` (security definer) so a signed-in user can remove their `auth.users` row; related profile/watchlist rows cascade.
