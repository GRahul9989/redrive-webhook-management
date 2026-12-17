# How to run Redrive — step by step

This guide starts from an empty laptop and ends with Redrive catching webhooks live in your browser. It uses Windows PowerShell commands. Notes for macOS and Linux are included where the commands differ.

---

## Step 1 — Install Node.js (one time)

1. Go to <https://nodejs.org> and install the **LTS** version (Node 24, or at least 20.19).
2. Open a **new** terminal and check that it worked:

   ```powershell
   node -v
   npm -v
   ```

   You should see something like `v24.x.x` and `11.x.x`.

You don't need Docker or a MongoDB installation.

## Step 2 — Get the project

- **From the zip:** right-click `Redrive.zip`, choose **Extract All**, and pick a folder such as `C:\Projects\Redrive`.
- **From GitHub:** run `git clone https://github.com/PARZIVALPRIME/Redrive.git`.

Open a terminal **inside the project folder**. It's the folder that contains `package.json`.

```powershell
cd C:\Projects\Redrive
```

> Tip: in VS Code, use **File → Open Folder**, select the project folder, then open **Terminal → New Terminal**.

## Step 3 — Install dependencies (one time, about 2 minutes)

```powershell
npm install
```

> If PowerShell says *"running scripts is disabled on this system"*, run this once and then try again:
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

## Step 4 — Check your settings file (`.env`)

- **From the zip:** `.env` is already included and filled in. It holds your MongoDB Atlas connection, sign-in password, and secrets. Skip to Step 5.
- **From GitHub:** `.env` is not in the repository, on purpose. Create it with:

  ```powershell
  npm run setup
  ```

  This generates secure secrets and **prints your sign-in password**. Then continue with **Option A** (`npm run dev:local`) in Step 5.
  To use MongoDB Atlas, run this instead:

  ```powershell
  npm run setup -- --force --mongo "mongodb+srv://USER:PASSWORD@your-cluster.mongodb.net/redrive"
  ```

Your **sign-in email** is the `OWNER_EMAIL` line in `.env`. Your **sign-in password** is the `OWNER_PASSWORD` line. Keep `.env` private. It is ignored by Git and is never pushed.
If `npm run setup` prints a local MongoDB URI but `npm run seed` tries another database, check whether `MONGODB_URI` is set in your shell or system environment; it overrides `.env`.

## Step 5 — Start Redrive

Pick **one** option. **Option A is recommended.**

### Option A — local MongoDB that keeps your data (recommended, no Docker or Atlas)

```powershell
npm run dev:local
```

This starts a **real MongoDB server on your laptop** at `mongodb://127.0.0.1:27017/redrive`, with its data saved in the project's `.data/mongodb` folder. It also starts the API, website, and demo receiver.

- **The first run** downloads MongoDB once, which can take a minute or two, then loads demo data.
- **Later runs keep everything** you created: events, sources, and destinations.
- To start again from fresh demo data, stop the app and run `npm run reset:local`.

Wait until the terminal shows:

```
  MongoDB:  mongodb://127.0.0.1:27017/redrive (data saved in .data/mongodb)
  Open http://localhost:5173
  Email:    owner@example.com
  Password: ...
```

> Want to look inside the database? Install [MongoDB Compass](https://www.mongodb.com/products/tools/compass) and connect to `mongodb://127.0.0.1:27017` while the app is running. Open the `redrive` database to see the `events`, `deliveries`, `sources`, `destinations`, and `users` collections fill up live.

### Option B — temporary database (throwaway quick demo)

```powershell
npm run dev:memory
```

This is the same as Option A, but the data is **wiped** when you stop it.

### Option C — your MongoDB Atlas cloud database

> **Company laptops often block this.** Security software such as Netskope or Zscaler can break the TLS connection to Atlas, which shows up as `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR` or *"Could not connect to MongoDB."* That is a network policy, not a bug. Use Option A on such laptops.

1. In Atlas, open **IP Access List** under **Network Access** in the left menu. Add this computer's current public IP and wait until it shows **Active**.
2. **First time only**, load the demo data. This clears any existing Redrive data in that database:

   ```powershell
   npm run seed
   ```

3. Start the app:

   ```powershell
   npm run dev
   ```

4. Check <http://127.0.0.1:4000/healthz>. It must show `"mongo":"connected"`.

## Step 6 — Sign in

1. Open **<http://localhost:5173>**.
2. Enter the email and password from Step 4. If there is no `.env` file, use `owner@example.com` / `redrive-local-demo-password`.

The sidebar should show a green **Live updates on** indicator.

> **What is each page?** [docs/PROJECT-GUIDE.md](docs/PROJECT-GUIDE.md) explains every screen, how a webhook flows through the system, and likely interview questions.

## Step 6b — Make it live on the internet (ngrok and GitHub)

With this set up, webhooks arrive **automatically from the real internet**, and you don't need to press anything during the demo.

| What | Where to get it | Required? |
|---|---|---|
| **ngrok authtoken** | Sign up free at [ngrok.com](https://dashboard.ngrok.com/signup), then copy it from [Your Authtoken](https://dashboard.ngrok.com/get-started/your-authtoken). | Yes, for a public URL |
| ngrok static domain | [Domains](https://dashboard.ngrok.com/domains) shows the free domain on your account, such as `something.ngrok-free.app`. Optional; without it, ngrok assigns one. | Optional |
| **GitHub token** | [Create a fine-grained token](https://github.com/settings/personal-access-tokens/new). Under **Repository access**, choose **Only select repositories** and select `Redrive`. Under **Permissions → Repository → Webhooks**, choose **Read and write**. Then generate and copy it. | Optional, for real GitHub events |

Add them to `.env`. Never commit or share this file.

```env
NGROK_AUTHTOKEN=paste-your-ngrok-token
NGROK_DOMAIN=
GITHUB_TOKEN=paste-your-github-token
GITHUB_REPO=PARZIVALPRIME/Redrive
DEMO_TRAFFIC_SECONDS=10
```

If you are creating `.env` from scratch, you can do it in one command instead:

```powershell
npm run setup -- --force --ngrok YOUR_NGROK_TOKEN --github-token YOUR_GITHUB_TOKEN --github-repo PARZIVALPRIME/Redrive
```

Restart with `npm run dev:local`. The terminal now prints:

```
  Public webhook URL: https://xxxx.ngrok-free.app/in/<source-token>   (only /in/... is exposed)
  GitHub: webhook active on PARZIVALPRIME/Redrive - push, star or open an issue to see it live
  Auto traffic: a sample webhook every 10s (set DEMO_TRAFFIC_SECONDS=0 to stop)
```

**What happens automatically:**

1. **Public URL:** Redrive starts a small server that only accepts webhooks (`/in/...`) and publishes it with ngrok. Your **dashboard and API are not exposed**; they stay on `localhost`.
2. **GitHub webhook:** Redrive creates a source called **GitHub · PARZIVALPRIME/Redrive** and registers a webhook on the repository pointing to the public URL. GitHub immediately sends a **`ping`** event, which appears in the Inbox within seconds. After that, every **push, star, issue, or pull request** on the repo arrives live and is signature-verified with the shared secret. When you stop the app, the webhook is removed from GitHub; the next start registers it again with the current URL.
3. **Automatic traffic:** every 10 seconds, a realistic signed webhook is sent **through the public ngrok URL**. Some are tampered or duplicated, so the Inbox, retries, and Needs attention stay active.

**Check it worked:** the **Overview** page shows a **Live webhook endpoint** panel with the public URL, GitHub status, and number of webhooks sent. The sidebar shows **Public endpoint online**. **Sources & destinations → Copy URL** now copies the public `https://…ngrok-free.app/in/…` address, which anyone on the internet can POST to.

**Demo talking point:** open the GitHub repo on your phone and star it, or edit the README and commit. The event appears in Redrive on the laptop a few seconds later.

> ngrok's free plan has monthly request limits. Ten-second auto traffic uses about 360 requests an hour, so turn it off with `DEMO_TRAFFIC_SECONDS=0` when you are not demonstrating.

## Step 7 — Watch it catch webhooks live (demo script)

| # | Do this | What you'll see |
|---|---|---|
| 1 | Go to **Inbox** and click **Send test webhook** | A real signed HTTP request reaches Redrive. A new row appears at the top **immediately** and is highlighted. |
| 2 | Click that new row | Headers, raw body, and a **verified** signature. Under **Deliveries**, *Local app* succeeds at once. *Flaky service* shows **503 → 503 → 200** as it retries live over about 5 seconds; don't refresh. |
| 3 | Go to **Sources & destinations → Git host → Tampered signature** | The request is rejected with HTTP 401 but saved with signature **failed** so you can inspect it. It is never forwarded. |
| 4 | Click **Duplicate delivery** | The same webhook is sent twice. The second copy is marked **duplicate**, and no second delivery is created. |
| 5 | Go to **Needs attention** and click **Redrive** | Dead-lettered deliveries are sent again and turn **succeeded**. |
| 6 | Send your own webhook from a **second terminal** (below) | It appears in the Inbox instantly. |
| 7 | Start live traffic in a **second terminal** (below) | The Overview and Inbox keep updating with new events. |

**Step 7.6 — send your own webhook.** In the app, go to **Sources & destinations → Catch-all (no signature) → Copy URL**. Then in a second terminal, run:

```powershell
curl.exe -X POST "PASTE_THE_URL_HERE" -H "content-type: application/json" -d '{\"hello\":\"world\"}'
```

On macOS or Linux, use `curl` and `-d '{"hello":"world"}'`.

**Step 7.7 — continuous live traffic.** In a second terminal in the project folder, run:

```powershell
npm run demo:traffic
```

It sends a mix of signed, unsigned, tampered, and duplicate webhooks every 3 seconds. Press **Ctrl+C** to stop it.

**Bonus — show retries running out and recovering:**

```powershell
npm run receiver:mode -- fail     # the receiver starts failing every request
npm run demo:send                 # send one webhook; watch it retry and end up "dead"
npm run receiver:mode -- ok       # the receiver is healthy again
```

Then click **Redrive** on that event. It succeeds.

## Step 8 — Stop

Press **Ctrl+C** in the terminal running Redrive. Answer `Y` if Windows asks *"Terminate batch job?"*.

## Step 9 — Run the tests (optional)

```powershell
npm test
npm run lint
npm run build
```

All of them should pass.

## Step 10 — Push to GitHub (from a laptop that allows it)

The zip already contains the Git history and the GitHub remote:

```powershell
git push -u origin main
```

If Git asks you to sign in, use the **PARZIVALPRIME** GitHub account. `.env`, `atlas-credentials.env`, the assessment PDF, and the blueprint are ignored by Git and **won't** be uploaded.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `EADDRINUSE` / port 4000, 4100, or 5173 already in use | Another copy is still running. Close that terminal or press Ctrl+C in it, then start again. |
| *Could not connect to MongoDB* | Add your current IP in Atlas **Network Access**, check `MONGODB_URI` in `.env`, or use `npm run dev:local`. |
| Atlas error `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR` or `SELF_SIGNED_CERT_IN_CHAIN` | A company security agent, such as Netskope or Zscaler, is intercepting the connection. Use `npm run dev:local`, or Atlas from a personal laptop. |
| *Could not start local MongoDB on port 27017* | An earlier `dev:local` or another MongoDB is still running. Close that terminal and try again. |
| *Email or password is incorrect* | Use the `OWNER_EMAIL` and `OWNER_PASSWORD` values from `.env`. If you changed them after the first run, run `npm run reset:local` (Option A) or `npm run seed` (Option C) so the account is recreated. |
| *Too many sign-in attempts* | Login is limited to 5 tries per 15 minutes. Wait, or restart the app. |
| `npm` blocked in PowerShell | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or use Command Prompt. |
| `demo:send` says *Run npm run seed first* | Start the app at least once with `npm run dev:local`, or run `npm run seed`, so the demo source exists. |
| Deliveries to *Local app* fail with a configuration error | Set `ALLOW_PRIVATE_DESTINATIONS=true` in `.env`; it is needed for the local demo receiver. Restart the app. |
| Overview says *ngrok SDK is not installed for this platform* | Run `npm install` again. Company networks may block ngrok's download (HTTP 403); use a personal network or laptop. |
| Overview shows an ngrok authentication error | `NGROK_AUTHTOKEN` is wrong. Copy it again from the ngrok dashboard. |
| GitHub says *cannot manage webhooks* | The token needs **Webhooks: Read and write** on that repository, and you must be the repository owner or an admin. |
| GitHub: *A public URL is required* | GitHub can't reach `localhost`. Set `NGROK_AUTHTOKEN` as well. |
| Port 4001 already in use | Another app is using the public ingest port. Set `INGEST_PORT=4002` in `.env`. |
