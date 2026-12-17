# Redrive — complete setup guide (from zero to a live demo)

This guide takes a fresh laptop to Redrive running with **real webhooks arriving from the internet**. Follow the parts in order. Each step says what to do, where to click, and how to check it worked.

**Time needed:** about 20–30 minutes the first time.

---

## Part 0 — What you will need (overview)

| # | Item | Required? | Where you get it | What Redrive uses it for |
|---|---|---|---|---|
| 1 | **Node.js 24 LTS** (20.19 or newer works) | Yes | <https://nodejs.org> | Runs the server, the website, and all scripts |
| 2 | **Git** | Yes | <https://git-scm.com/downloads> | Downloads the code from GitHub |
| 3 | **ngrok account + authtoken** | For live internet webhooks | <https://dashboard.ngrok.com/signup> | Gives your laptop a public HTTPS address so GitHub can send webhooks to it |
| 4 | **GitHub personal access token** (fine-grained) | For real GitHub events | <https://github.com/settings/personal-access-tokens/new> | Lets Redrive add its webhook to your repository automatically at startup |
| 5 | ngrok static domain | Optional | ngrok dashboard → **Domains** | Keeps the same public address every time you start |
| 6 | MongoDB Atlas connection string | Optional | <https://cloud.mongodb.com> | Only if you want a cloud database. **Not needed**, because Redrive runs its own local MongoDB. |
| 7 | MongoDB Compass | Optional | <https://www.mongodb.com/products/tools/compass> | Lets you look inside the database during the demo |

**You do not need:** Docker, a MongoDB installation, or any paid plan.

> **Corporate laptops:** security software such as Netskope or Zscaler often blocks ngrok and MongoDB Atlas. If you see `403` while installing, or TLS errors, use a personal laptop and network.

---

## Part 1 — Install the tools

### 1.1 Node.js

1. Open <https://nodejs.org> and download the **LTS** installer for your system.
2. Run it and accept the defaults.
3. Open a **new** terminal (PowerShell on Windows, Terminal on macOS) and check the installation:

   ```powershell
   node -v      # should print v24.x.x (v20.19 or newer is fine)
   npm -v       # should print 10.x or 11.x
   ```

### 1.2 Git

1. Install Git from <https://git-scm.com/downloads> with the default options.
2. Check it:

   ```powershell
   git --version
   ```

### 1.3 (Windows only) Allow npm scripts in PowerShell

If any `npm` command later fails with *"running scripts is disabled on this system"*, run this once:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

---

## Part 2 — Get the code

```powershell
cd $HOME\Desktop          # or any folder you like
git clone https://github.com/PARZIVALPRIME/Redrive.git
cd Redrive
npm install
```

`npm install` takes 1–3 minutes. It downloads every library listed in `package.json`, including ngrok's small native component for your operating system.

**Check:** the folder now contains `node_modules`, and the command finished without `ERR!` lines.

> Already have the project? Run `git pull` and then `npm install` instead.

---

## Part 3 — Get your ngrok authtoken (public URL)

**Why:** GitHub lives on the internet and cannot reach `localhost` on your laptop. ngrok creates a secure tunnel and gives you a public HTTPS address, such as `https://something.ngrok-free.app`, that forwards to your laptop.

1. Go to <https://dashboard.ngrok.com/signup> and create a free account. Google or GitHub sign-in is fine.
2. Verify your email if asked.
3. In the ngrok dashboard's left menu, open **Getting Started → Your Authtoken**. You can also go directly to <https://dashboard.ngrok.com/get-started/your-authtoken>.
4. Click **Copy**. The token is a long string of letters and numbers.
5. Paste it somewhere private for Part 5, such as a note on your laptop. **Do not** email it, commit it, or paste it into chat.

**Optional: a fixed address.** Open **Domains** in the ngrok dashboard (<https://dashboard.ngrok.com/domains>). The free plan includes one domain, such as `your-name.ngrok-free.app`. Copy it if you want the same URL every run. Without it, ngrok still works and may assign an address automatically.

> You do **not** need to install the ngrok program or run `ngrok http ...`. Redrive includes ngrok's official Node.js library and opens the tunnel itself.

---

## Part 4 — Create your GitHub token (real GitHub events)

**Why:** with a webhook on your repository, GitHub sends an event to Redrive every time someone stars it, pushes code, or opens an issue. Normally you would add that webhook by hand in the repository settings and update it every time the ngrok address changes. The token lets Redrive **add the webhook for you at startup and remove it when you stop**.

The token grants **only** permission to manage webhooks on **one** repository. It cannot read your code or change anything else.

1. Sign in to GitHub as **PARZIVALPRIME**, the account that owns the repository.
2. Open <https://github.com/settings/personal-access-tokens/new>. To get there manually, click your **profile picture → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
3. Fill in the form:

   | Field | What to choose |
   |---|---|
   | **Token name** | `redrive-webhooks` |
   | **Expiration** | 30 days, or any date after your interview |
   | **Resource owner** | Your account (`PARZIVALPRIME`) |
   | **Repository access** | **Only select repositories** → choose **PARZIVALPRIME/Redrive** |
   | **Permissions → Repository permissions → Webhooks** | **Read and write** |

   GitHub automatically adds **Metadata: Read-only**. That is normal. Leave everything else as **No access**.
4. Click **Generate token**.
5. **Copy the token now.** It starts with `github_pat_`, and GitHub shows it only once. Keep it private, like the ngrok token.

> **Classic tokens also work**, but they are broader. If you use one, give it only the `admin:repo_hook` scope.

---

## Part 5 — Create your settings file (`.env`)

Redrive reads its settings from a file named `.env` in the project folder. Git ignores this file, so it is never uploaded.

### Option A — one command (recommended)

In the project folder, replace the two placeholders with your tokens:

```powershell
npm run setup -- --force --ngrok PASTE_NGROK_TOKEN --github-token PASTE_GITHUB_TOKEN --github-repo PARZIVALPRIME/Redrive
```

To use a fixed ngrok domain, also add `--ngrok-domain your-name.ngrok-free.app`.

The command:

- creates `.env` with **new random secrets**
- writes your ngrok token, GitHub token, and repository into it
- turns on automatic demo traffic every 10 seconds
- **prints your sign-in email and password.** Write them down.

`--force` overwrites an existing `.env`. Leave it out the first time if you are unsure. Without `--force`, the command refuses to overwrite.

### Option B — edit `.env` by hand

Copy `.env.example` to `.env`, open it in VS Code, and fill in the values from the table below.

### Every setting explained

| Setting | Example | Meaning |
|---|---|---|
| `NODE_ENV` | `development` | Mode the server runs in. Keep `development`. |
| `PORT` | `4000` | Port of the private API and dashboard backend |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Address of the website, used for browser security rules |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/redrive` | Database address. `dev:local` overrides this with its own local MongoDB. |
| `JWT_SECRET` | 64 random characters | Signs your login session. Generated by setup. |
| `OWNER_EMAIL` | `owner@example.com` | The sign-in email |
| `OWNER_PASSWORD` | random | The sign-in password. Generated and printed by setup. |
| `ALLOW_PRIVATE_DESTINATIONS` | `true` | Allows forwarding to `localhost` for the demo receiver. Use `false` on public servers. |
| `RECEIVER_URL` | `http://localhost:4100/hooks` | The demo "your app" that receives forwarded webhooks |
| `RECEIVER_SECRET` | random | Secret Redrive uses to sign what it forwards to the demo receiver |
| `NGROK_AUTHTOKEN` | `2abc…` | **Your ngrok token** (Part 3). Empty means no public URL. |
| `NGROK_DOMAIN` | `your-name.ngrok-free.app` | Optional fixed ngrok address |
| `INGEST_PORT` | `4001` | Local port of the public-only webhook server that ngrok points at |
| `GITHUB_TOKEN` | `github_pat_…` | **Your GitHub token** (Part 4). Empty means no automatic GitHub webhook. |
| `GITHUB_REPO` | `PARZIVALPRIME/Redrive` | Which repository gets the webhook |
| `DEMO_TRAFFIC_SECONDS` | `10` | Sends a sample webhook every N seconds. `0` turns this off. |

---

## Part 6 — Start Redrive

```powershell
npm run dev:local
```

This single command starts everything:

1. A **real MongoDB database** on your laptop. Its data is saved in `.data/mongodb` and kept between runs. The first run downloads MongoDB once, which takes about 1 minute.
2. **Demo data**, loaded on the first run only.
3. The **API and delivery worker** on port 4000.
4. The **website** on port 5173.
5. The **demo receiver** ("your app") on port 4100.
6. The **public webhook server** on port 4001, **ngrok tunnel**, **GitHub webhook**, and **automatic traffic**.

Wait until the terminal shows something like:

```
  MongoDB:  mongodb://127.0.0.1:27017/redrive (data saved in .data/mongodb)
  Open http://localhost:5173
  Email:    owner@example.com
  Password: (OWNER_PASSWORD from your .env)

  Public webhook URL: https://your-name.ngrok-free.app/in/<source-token>   (only /in/... is exposed)
  GitHub: webhook active on PARZIVALPRIME/Redrive - push, star or open an issue to see it live
  Auto traffic: a sample webhook every 10s (set DEMO_TRAFFIC_SECONDS=0 to stop)
```

Leave this terminal open. Closing it stops Redrive.

---

## Part 7 — Check everything works

| # | Check | What you should see |
|---|---|---|
| 1 | Open <http://localhost:5173> and sign in | The **Overview** page |
| 2 | Look at the **Live webhook endpoint** panel on Overview | Public URL shown; GitHub says **Webhook active on PARZIVALPRIME/Redrive**; Auto traffic counter increasing |
| 3 | Look at the bottom of the sidebar | Green **Live updates on** and green **Public endpoint online** |
| 4 | Open **Inbox** | New rows appearing every ~10 s by themselves; a **`ping`** row from the **GitHub · PARZIVALPRIME/Redrive** source |
| 5 | On your phone, open the repository on GitHub and tap **Star** | A **`star.created`** row appears within seconds, with signature **verified** |
| 6 | In GitHub: repository **Settings → Webhooks** | A webhook pointing to your ngrok address, with a green tick on recent deliveries |
| 7 | Open <http://127.0.0.1:4000/healthz> | `{"status":"ok","mongo":"connected",...}` |

If a check fails, see [Part 10 — Troubleshooting](#part-10--troubleshooting).

---

## Part 8 — Demo routine (no clicking needed)

1. Start `npm run dev:local` **5 minutes before** the interview and sign in.
2. Show **Overview**: the live endpoint panel, stats, and chart.
3. Show **Inbox**: events arrive by themselves. Open one with two deliveries to show **Flaky service** retrying (503 → 503 → 200).
4. **Star or unstar the repository from your phone**, and the real event arrives live.
5. Open a **failed** signature event and a **duplicate** event, then explain them.
6. **Needs attention → Redrive** one dead delivery.

A full talk-through script is in [docs/INTERVIEW-HANDBOOK.md](docs/INTERVIEW-HANDBOOK.md), section 21.

---

## Part 9 — Everyday commands

| Command | What it does |
|---|---|
| `npm run dev:local` | Starts everything; data is kept |
| `Ctrl + C` in that terminal | Stops everything and removes the GitHub webhook |
| `npm run reset:local` | Deletes local data; the next start reloads fresh demo data |
| `npm run dev:memory` | Same as `dev:local`, but data is thrown away on exit |
| `npm test` | Runs all 30 automated tests |
| `npm run lint` / `npm run build` | Code-style check / production build of the website |
| `npm run receiver:mode -- fail` | Makes the demo receiver fail, to show retries ending in **dead** |
| `npm run receiver:mode -- ok` | Makes the demo receiver healthy again |
| `npm run demo:traffic` | Extra sample traffic from a second terminal |

---

## Part 10 — Troubleshooting

| Problem | Fix |
|---|---|
| Overview: *ngrok SDK is not installed for this platform* | Run `npm install` again. A company network may block ngrok's download (`403`); use another network. |
| Overview: an ngrok error mentioning *authentication* or *authtoken* | `NGROK_AUTHTOKEN` is wrong. Copy it again from the ngrok dashboard. |
| ngrok error about the domain | `NGROK_DOMAIN` does not belong to your account. Clear it or copy it from **Domains**. |
| GitHub: *cannot manage webhooks* | The token lacks **Webhooks: Read and write** on this repository, or the token was made for a different repository. Create a new one (Part 4). |
| GitHub: *GITHUB_TOKEN is invalid or expired* | Generate a new token and update `.env`. |
| GitHub: *A public URL is required* | ngrok is not running. Fix the ngrok error first. |
| Webhook in GitHub settings shows red errors | Redrive was stopped while GitHub tried to deliver. Start Redrive again; it re-registers the webhook. |
| *Could not start local MongoDB on port 27017* | An old Redrive is still running. Close its terminal and try again. |
| `EADDRINUSE` for 4000, 4001, 4100, or 5173 | Another copy is running. Close it. For 4001, you can set `INGEST_PORT=4002`. |
| *Email or password is incorrect* | Use `OWNER_EMAIL` and `OWNER_PASSWORD` from `.env`. If you changed them after the first run, run `npm run reset:local`. |
| *Too many sign-in attempts* | Wait 15 minutes or restart the app. |
| Nothing new appears in Inbox | Check `DEMO_TRAFFIC_SECONDS` is above 0 and the sidebar says **Live updates on**. |

---

## Part 11 — Security checklist

- `.env` holds your tokens and passwords. It is in `.gitignore` and never uploaded. **Never commit or share it.**
- Only the webhook endpoint (`/in/...`) is public. Your dashboard and API stay on `localhost`.
- The GitHub token can only manage webhooks on one repository, and it expires on the date you chose.
- After the interview, revoke the GitHub token (**Settings → Developer settings → Fine-grained tokens → Delete**). You can also regenerate the ngrok token in its dashboard.
- ngrok's free plan has monthly request limits. Set `DEMO_TRAFFIC_SECONDS=0` when you are not presenting.
