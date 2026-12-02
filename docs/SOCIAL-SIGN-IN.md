# 🔑 Signing in with another account

The **Social sign-in** plugin lets people sign in to a Funa CMS site with an account they already
have: Google, GitHub, Microsoft, Facebook or Discord. This guide sets one up from start to finish.

- [How it works](#how-it-works)
- [Setting up a service](#setting-up-a-service)
- [Each service](#each-service)
- [Who gets in](#who-gets-in)
- [When something goes wrong](#when-something-goes-wrong)

## How it works

A service appears on the sign-in page when both of these are true:

1. The plugin is on, and the service is turned on under **Settings › Social sign-in**.
2. The server has that service's two keys in its environment: `<NAME>_CLIENT_ID` and
   `<NAME>_CLIENT_SECRET`.

The keys live only in the server's environment, never in the database or the admin, so a database
backup or an admin account can't leak them. The Settings tab shows which keys are missing, by name.

## Setting up a service

1. Under **Plugins**, turn on **Social sign-in**.
2. Under **Settings › Social sign-in**, turn on the service and save. It says **Needs its keys**, and
   **How to set up** opens with the steps below.
3. Make an app in the service's developer console. Where it asks where to send people back (the
   _redirect URI_ or _callback URL_), paste the address the Settings tab shows. It's always your site's
   address followed by `/api/auth/callback/<service>`:

   ```
   https://your-site.example/api/auth/callback/google
   ```

4. Copy the app's client ID and client secret into the server's environment:

   ```sh
   GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-…
   ```

   With Docker, put them in the `.env` file or the container's environment. On Cloudflare Workers, set
   them as secrets: `bunx wrangler secret put GOOGLE_CLIENT_SECRET`.

5. Restart the server. The Settings tab now says **On the sign-in page**.

`BASE_URL` must be the address people use to reach the site, since the callback address is built from
it. A service refuses to send people back to an address it wasn't given.

## Each service

| Service   | Where to make the app                                                                                                       | Variables                                                                        | Notes                                                                                                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Google    | [Google Cloud console › Credentials](https://console.cloud.google.com/apis/credentials)                                     | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                                       | Create an **OAuth client ID** of type **Web application**. Set up the consent screen first; until it's published, only test users you list can sign in                                                             |
| GitHub    | [GitHub › Developer settings › OAuth Apps](https://github.com/settings/developers)                                          | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`                                       | **New OAuth App**. The callback address goes in **Authorization callback URL**. Use an OAuth App, not a GitHub App                                                                                                 |
| Microsoft | [Microsoft Entra › App registrations](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade) | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, optional `MICROSOFT_TENANT_ID` | Add a **Web** platform with the callback address. The secret is under **Certificates & secrets**. `MICROSOFT_TENANT_ID=common` (the default) takes any account; your directory's ID takes only your organisation's |
| Facebook  | [Meta for Developers › My Apps](https://developers.facebook.com/apps/)                                                      | `FACEBOOK_CLIENT_ID`, `FACEBOOK_CLIENT_SECRET`                                   | Add **Facebook Login**, and the callback address under **Valid OAuth Redirect URIs**. The ID and secret are the **App ID** and **App secret**                                                                      |
| Discord   | [Discord Developer Portal](https://discord.com/developers/applications)                                                     | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`                                     | Under **OAuth2**, add the callback address to **Redirects**                                                                                                                                                        |

## Who gets in

- **Someone new to the site** gets an account only where sign-ups are open (`ALLOW_REGISTRATION=true`),
  just as with email. They start as a **subscriber**, like anyone who signs up. Where sign-ups are
  closed, an administrator adds them under **Users** first, with the same address they use at the
  service.
- **Someone who already has an account** is signed in to it when the service says it has confirmed
  the address is theirs. If it hasn't, they're asked to sign in with their password and connect the
  service from their profile. This stops anyone from taking over an account by making a service
  account with someone else's address.
- **Under Your profile**, anyone can connect a service, even one using another address, or disconnect
  one, as long as another way to sign in remains. Someone who only ever signed in with a service can
  add a password with **Forgot your password?** on the sign-in page, where email is set up.

## When something goes wrong

The sign-in page says what happened in plain words when someone comes back from a service with a
problem.

| What they see                                               | What to do                                                                                                                          |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| There's no account here for your address                    | Sign-ups are closed. Add them under Users, or set `ALLOW_REGISTRATION=true`                                                         |
| An account here already uses that address                   | The service didn't confirm the address. Sign in with the password, then connect the service under Your profile                      |
| That account is already connected to someone else's account | Disconnect it from the other account first                                                                                          |
| The service didn't share an email address                   | Let the service share the address (on GitHub, a public or verified primary address), or sign in with email                          |
| The service shows its own error before coming back          | Usually the callback address. Copy it again from the Settings tab: it must match exactly, including `https` and no slash at the end |
