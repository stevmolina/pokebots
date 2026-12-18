# Private review mailbox

This optional service handles a single synthetic account. It is separate from the app,
the sample server and the account service. Normal authentication stays in place. A reviewer
who gets an email challenge can sign in to this mailbox with a separate password.

## Install

1. Use a dedicated subdomain with its own address and MX records. Set `MAIL_HOST` to that
   hostname. Never change the domain that receives normal mail.
2. In an owner-only `private` folder, supply four files readable by UID 1000 only.
   Use `address` for one lower-case demo address on that subdomain, `viewer` for a new
   random mailbox password with at least 32 characters, and `smtp.crt` and `smtp.key`
   for the dedicated mail certificate chain and its key. Keep all app and admin credentials
   out of this directory. The reviewer gets only the dedicated demo sign-in details.
3. Put HTTPS in front of port 8787. The default binding is loopback. For a containerized proxy
   set `PROXY_GATEWAY` to its private gateway address only. Preserve Host, set X-Forwarded-Proto
   to https and disable request body and cookie logging. Run `docker compose up --build -d`.
   Incoming mail on port 25 requires STARTTLS. No mail is forwarded.
4. To rotate the viewer password or renew the certificate, update the corresponding files
   and recreate the container. Run `docker compose down` when review ends. Remove the
   dedicated proxy route and DNS records once the account no longer needs them.

## Check

Run `bun install --frozen-lockfile` here followed by `node inbox.test.mjs`.
The fixtures use a temporary signing key and synthetic addresses. Live checks should verify
the actual email arrives, anonymous /code returns 401, and signing out invalidates the session.

Only the newest signed WorkOS verification or sign-in code can appear. The message body and
links are discarded. The code expires within ten minutes. Sessions expire after fifteen minutes.
The global limit is eight attempts per minute. Restarting clears all in-memory state.
