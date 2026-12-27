# Install the planning app

You will end up with SlopPipe running in Docker on your server, open on your phone, with your
saves committed to git by a small host service.

This page is the short path. Every option, and building the image yourself, is in the
[README](https://github.com/sloppipe/sloppipe/blob/main/README.md).

Placeholders: `<repo-dir>` is your clone (absolute path), `<stack-dir>` a folder for the running
stack (for example `stacks/sloppipe` in your home folder), `<server-ip>` the address you type in the
browser.

## What you need

- A Linux server or computer with Docker and the Compose plugin.
- Git and Git LFS (`git lfs install` once per user): reference images in your plans use LFS.
- For the commit service: `bash`, `git`, `git-lfs`, `python3` and `flock` on the host, and a git
  identity (`user.name`, `user.email`) in the checkout.

## 1. Clone the repository

```sh
git clone -o upstream https://github.com/sloppipe/sloppipe.git <repo-dir>
git -C <repo-dir> lfs pull
```

The remote is called `upstream` so that `origin` stays free for your own private repository, where
your plans will go. Keep this clone on `main`: the app shows and edits its `content/` folder.

## 2. Create the stack folder

```sh
mkdir -p <stack-dir>/run && cd <stack-dir>
cp <repo-dir>/sloppipe/deploy/compose.yaml compose.yaml
cp <repo-dir>/sloppipe/deploy/.env.example .env && chmod 600 .env
```

Fill in `.env`:

| Key | Value |
|---|---|
| `POSTGRES_PASSWORD` | a random secret: `openssl rand -hex 32` |
| `BETTER_AUTH_SECRET` | a second random secret, at least 32 characters |
| `SLOPPIPE_LAN_ORIGINS` | every address you will type in the browser, exactly `scheme://host:port`, comma-separated, for example `http://<server-ip>:3230` |
| `SLOPPIPE_REPO_DIR` | `<repo-dir>`, absolute |
| `SLOPPIPE_UID`, `SLOPPIPE_GID` | the owner of the checkout: `id -u` and `id -g` |
| `SLOPPIPE_IMAGE` | optional. Empty means `ghcr.io/sloppipe/sloppipe:latest`. To stay on one version, pin a release tag, for example `ghcr.io/sloppipe/sloppipe:2026.12.18` (tags are listed on the GitHub Releases page). |
| `PUBLIC_BASE_URL`, `OIDC_*` | leave empty for now (see [Login](#optional-login)) |

To write the two secrets without them showing on screen:

```sh
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 32)|" .env
sed -i "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -hex 32)|" .env
```

The compose file publishes port `3230` on every interface of the machine. To keep it on one
address, change the line to `<server-ip>:3230:3000` and keep `SLOPPIPE_LAN_ORIGINS` in step.

## 3. Pull and start

```sh
cd <stack-dir>
docker compose pull
docker compose up -d                          # the app migrates its database on start
docker compose ps                             # both containers "healthy" after about 20 seconds
curl -fsS http://<server-ip>:3230/api/health
```

You see `{"status":"ok","checks":{"database":"ok"}}`.

## 4. First run

Open `http://<server-ip>:3230` on your phone or computer. You land in the Inbox. A yellow bar says
**Commit service has not reported yet** until you set up step 5.

Open **Settings** (bottom bar on a phone, sidebar on a computer) to check the install:

![Settings on a phone: Access with Login off and Playtest links without sign-in, LAN origins, Theme, Content root with checks](./images/settings.webp){.phone}

| Block | What to look for |
|---|---|
| Access | Login is **Off (LAN only)**. That is expected until you set up login. |
| LAN origins | The addresses from `.env` (locked). Add more here, for example a VPN address. |
| Theme | System, Light or Dark. |
| Content root | Path, Git on `main`, `content/ writable` and Validate all with a check mark. |
| Commit service | The last run of step 5. |
| Index | **Rebuild index** rebuilds search from the files. |

A 403 page means the address you typed is not in `SLOPPIPE_LAN_ORIGINS` (scheme, host and port must
match exactly).

Next: [capture your first idea](./ideas).

## 5. The commit service

When you save in the app, it writes the files and drops a request in `<stack-dir>/run/`. The commit
service, a systemd user service on the host, validates the content with the committed
`./gametime validate`, commits only paths under `content/` and pushes `main` to one remote. It never
force-pushes and skips while the checkout is not on `main`.

Decide where your plans go first. They are yours: do not push them to the shared repository.

```sh
git -C <repo-dir> remote add origin <your-private-repo-url>
<repo-dir>/sloppipe/deploy/install-committer.sh <stack-dir> <repo-dir>
systemctl --user link <stack-dir>/systemd/sloppipe-committer.service \
  <stack-dir>/systemd/sloppipe-committer.path <stack-dir>/systemd/sloppipe-committer.timer
systemctl --user daemon-reload
systemctl --user enable --now sloppipe-committer.path sloppipe-committer.timer
loginctl enable-linger "$USER"
```

The install script also marks `<repo-dir>` as the live checkout (`git config gametime.live true`), which is
what tells coding agents not to switch branches, stash or rebase there.

No private repository? Add `--no-push` to the `ExecStart=` line of
`<stack-dir>/systemd/sloppipe-committer.service` and back up `<repo-dir>` yourself.

Check it:

```sh
systemctl --user start sloppipe-committer.service
journalctl --user -u sloppipe-committer.service -n 20 --no-pager
cat <stack-dir>/run/committer-status.json
```

In the app the yellow bar goes away, and Settings, Commit service shows the branch, the last
commits, the push result, validation and plan check.

It runs on every save and every 10 minutes. To get a message when a push or validation fails or a
new proposal waits, put `SLOPPIPE_NOTIFY_CMD=<command>` in `<stack-dir>/committer/committer.env`;
the message is added as the last argument.

## 6. Back up

| What | How |
|---|---|
| Your plans | Git commits in `<repo-dir>`, pushed to your remote. `git lfs push --all origin` to be sure reference files went too. |
| Settings, playtest links and the search index | `docker compose exec -T sloppipe-db pg_dump -U sloppipe -Fc sloppipe > sloppipe-$(date +%F).dump` |
| Secrets | A private copy of `<stack-dir>/.env`. |

The index rebuilds itself from the files, so losing the database loses settings and playtest links,
not plans.

## Optional: login {#optional-login}

With login on, every page needs a session from your OpenID Connect provider (the app was built
against Pocket ID). You need an HTTPS address that reaches the app (a reverse proxy or tunnel):

1. At the provider, create a client with the redirect URL
   `<public-url>/api/auth/oauth2/callback/pocket-id` and allow only your own account.
2. In `.env`: `PUBLIC_BASE_URL`, `OIDC_DISCOVERY_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`.
3. `docker compose up -d`, then turn on **Login** under Settings, Access.

While login is off, the app refuses every request that arrives through the public address. Never
expose the port to the internet without login: anyone who reaches it can change your plans.

## Update

```sh
cd <repo-dir> && git pull --no-rebase upstream main
cd <stack-dir> && docker compose pull && docker compose up -d
```

Read [`docs/UPDATING.md`](https://github.com/sloppipe/sloppipe/blob/main/docs/UPDATING.md) after
each pull: it lists changes that need you to do something, such as a new `.env` key or a changed
`compose.yaml` (`diff <repo-dir>/sloppipe/deploy/compose.yaml <stack-dir>/compose.yaml`). If
`sloppipe/deploy/` changed the commit service files, run `install-committer.sh` again, then
`systemctl --user daemon-reload` and
`systemctl --user restart sloppipe-committer.path sloppipe-committer.timer`.

With a pinned `SLOPPIPE_IMAGE`, change the tag in `.env` first.

## Stop or remove

```sh
cd <stack-dir> && docker compose stop          # stop; docker compose up -d starts again
systemctl --user disable --now sloppipe-committer.path sloppipe-committer.timer
docker compose down                            # remove containers and network, keep the database
docker compose down -v                         # also delete the database
```

Your plans stay in `<repo-dir>/content/` and its git history in every case.
