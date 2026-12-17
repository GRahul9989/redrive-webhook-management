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

  This generates secure secrets and **prints your sign-in password**. For the easiest run, continue with **Option A** (`npm run dev:memory`); setup does not install or start a persistent MongoDB server.
  To use MongoDB Atlas, run this instead:

  ```powershell
  npm run setup -- --force --mongo "mongodb+srv://USER:PASSWORD@your-cluster.mongodb.net/redrive"
  ```

Your **sign-in email** is the `OWNER_EMAIL` line in `.env`. Your **sign-in password** is the `OWNER_PASSWORD` line. Keep `.env` private. It is ignored by Git and is never pushed.
If `npm run setup` prints a local MongoDB URI but `npm run seed` tries another database, check whether `MONGODB_URI` is set in your shell or system environment; it overrides `.env`.

## Step 5 — Start Redrive

Pick **one** option.

### Option A — temporary database (always works, best for a quick demo)

```powershell
npm run dev:memory
```

This starts a temporary MongoDB server, demo data, the API, the website, and a demo receiver. The first time, it downloads MongoDB once, which can take a minute. Wait until the terminal shows:

```
  Open http://localhost:5173
  Email:    owner@example.com
  Password: ...
```

Data is wiped when you stop it.

### Option B — your MongoDB Atlas database (data persists)

1. Make sure Atlas allows this computer. In Atlas, open **IP Access List** under **Network Access** in the left menu. Click **Add IP Address** and add this computer's current public IP, then wait until it shows **Active**.
2. **First time only**, load the demo data. This clears any existing Redrive data:

   ```powershell
   npm run seed
   ```

3. Start the app:

   ```powershell
   npm run dev
   ```

If you see *"Could not connect to MongoDB"*, check the Atlas IP list or use Option A.

## Step 6 — Sign in

1. Open **<http://localhost:5173>**.
2. Enter the email and password from Step 4. With Option A and no `.env`, use `owner@example.com` / `redrive-local-demo-password`.

The sidebar should show a green **Live updates on** indicator.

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
| *Could not connect to MongoDB* | Add your current IP in Atlas **Network Access**, check `MONGODB_URI` in `.env`, or use `npm run dev:memory`. |
| Atlas error `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR` or `SELF_SIGNED_CERT_IN_CHAIN` | A company security agent, such as Netskope or Zscaler, is intercepting the connection. Use a personal laptop or `npm run dev:memory`. |
| *Email or password is incorrect* | Use the `OWNER_EMAIL` and `OWNER_PASSWORD` values from `.env`. With Option B, run `npm run seed` after changing them. |
| *Too many sign-in attempts* | Login is limited to 5 tries per 15 minutes. Wait, or restart the app. |
| `npm` blocked in PowerShell | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or use Command Prompt. |
| `demo:send` says *Run npm run seed first* | Start the app at least once with `npm run dev:memory`, or run `npm run seed`, so the demo source exists. |
| Deliveries to *Local app* fail with a configuration error | Set `ALLOW_PRIVATE_DESTINATIONS=true` in `.env`; it is needed for the local demo receiver. Restart the app. |
