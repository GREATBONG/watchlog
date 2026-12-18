# Setting up Watchlog

Watchlog is a private log of the anime, series and movies you watch. It runs in the browser, installs like an app on your PC and phone, and keeps them in sync through a **private GitHub repository that only ever holds a locked (encrypted) file**.

**The app is online at <https://greatbong.github.io/watchlog/>**

Already done for you:

- the public repository [GREATBONG/watchlog](https://github.com/GREATBONG/watchlog), holding only the app (it republishes itself whenever it changes);
- the **private** repository `GREATBONG/watchlog-data`, still empty, where the locked copy of your list will go.

What's left takes about 10 minutes: make one access token, then set up your PC and your phone.

---

## What goes where

| Thing | Where it lives | Who can see it |
| --- | --- | --- |
| The app itself | Public repository `watchlog`, served by GitHub Pages | Anyone with the link, but it's only the app, with none of your data |
| Your list | On each of your devices | Only you |
| The synced copy of your list | Private repository `watchlog-data`, as one scrambled file | Nobody can read it without your passphrase, not even GitHub |
| Your passphrase | In your head (and a password manager, if you use one) | Only you. It's never uploaded. |

---

## 1. Make an access token (lets Watchlog write to `watchlog-data` only)

1. Open this link while signed in to GitHub as **GREATBONG**. It fills in most of the form for you:

   <https://github.com/settings/personal-access-tokens/new?name=Watchlog&description=Lets%20Watchlog%20sync%20its%20locked%20file&target_name=GREATBONG&expires_in=366&contents=write>

2. Check the form:
   - **Token name:** `Watchlog`
   - **Expiration:** the longest it allows (about a year). Put a reminder in your calendar; renewing takes two minutes (see *When the token expires*).
   - **Repository access:** choose **Only select repositories** → pick **watchlog-data**. (This one isn't filled in by the link.)
   - **Permissions → Repository permissions → Contents:** **Read and write**. Leave everything else as it is.
3. Click **Generate token** and copy it (it starts with `github_pat_`). GitHub shows it only once. Keep it to paste in the next step; you don't need to store it anywhere else.

This token can only touch `watchlog-data`. It can't see your other repositories or your account settings.

## 2. Set up your PC

1. Open <https://greatbong.github.io/watchlog/> in **Chrome** or **Edge**.
2. Install it: click the **install icon** at the right end of the address bar (or menu → *Apps → Install Watchlog*). It opens in its own window and appears in the Start menu.
3. In Watchlog, open **Settings** (the sliders icon, top right) → **Set up on my first device**, and enter:
   - username `GREATBONG`
   - repository `watchlog-data` (already filled in)
   - the token from step 1
   - a **passphrase**, typed twice. Pick something long you'll remember, like four random words.
4. Click **Connect**. You'll see **Synced just now**.

> **Don't forget the passphrase.** It locks your list before anything is uploaded and never leaves your devices. If you lose it, nobody can open the synced copy, not even you. Your devices still keep their own copies, but write the passphrase down somewhere safe.

## 3. Set up your phone

1. On the PC, open **Settings → Link another device** and press **Copy code**. Send the code to yourself any way you like (a note, a chat with yourself, email). It's locked with your passphrase, so it's useless to anyone who doesn't know it.
2. On the phone, open <https://greatbong.github.io/watchlog/>:
   - **Android (Chrome):** menu **⋮ → Add to Home screen → Install**. Choose **Install**, not *Create shortcut*.
     If the menu shows **Open in Chrome**, the link opened inside another app (WhatsApp, Gmail, …), whose built-in browser can only make shortcuts. Tap **Open in Chrome** first, or type the address into Chrome yourself.
     Still only a shortcut? Delete any old Watchlog shortcut, make sure the phone has some free storage, and try again: Chrome needs the Play Store to build the installed app.
   - **iPhone (Safari):** **Share** button → **Add to Home Screen**. Always open Watchlog from the Home Screen icon. iPhones may clear data of websites that haven't been opened for a while, but not of apps added to the Home Screen.
3. Open Watchlog from the new icon, tap **I already use Watchlog on another device**, paste the code and type your passphrase.

Done. Changes sync on their own: a few seconds after you edit something, when you reopen the app, and every few minutes while it's open. The pill at the top shows the sync status; tap it to sync right away.

## 4. Lock it with Windows Hello or your fingerprint (optional, on each device)

In Watchlog, open **Settings → App lock → Turn on the lock** and confirm with Windows Hello (PC) or your fingerprint or face (phone). From then on Watchlog asks for it when it opens, and again after you've been away for a while (1 minute by default; change it under **Lock again**). The lock icon at the top locks it right away.

- Your fingerprint or face never reaches Watchlog: the device checks you and only answers yes or no. There's no server involved.
- The device saves a passkey called **Watchlog lock**, holding no name or email. On Android it may show up in Google Password Manager, and on iPhone in Passwords.
- **If the device's unlock ever stops working** (say, after resetting Windows Hello), choose **Use my sync passphrase** on the lock screen. Without sync, the only way back in is **Can't unlock? → Erase Watchlog on this device**, then restoring a backup file. So turn on sync or download a backup before turning on the lock.
- The lock keeps people out of the app on an unlocked device. Someone with full control of your computer and its developer tools could still read the data the browser stores, as with any website. The copy on GitHub is always encrypted with your passphrase.

---

## Using it

- **Add** (bottom right) → Anime, Series or Movie → type the name. Posters, episode counts, seasons and episode names come in by themselves.
- **Share from a streaming app (Android, and Chrome/Edge on a PC):** in Netflix, Crunchyroll, Prime Video, JioHotstar and others, tap **Share** and pick **Watchlog**. It finds the title and opens it ready to add. If it's already on your list and the share names an episode (Crunchyroll episode links do), it moves you to that episode.
- **Paste a link (everywhere, iPhone included):** copy the link from any streaming app or site, open **Add** and paste it into the search box, or press **Paste link**.
- **Netflix history:** **Settings → Bring in your Netflix history** adds everything you've watched there in one go, with the season and episode you reached. Get the file on netflix.com: **Account → Profiles →** your profile **→ Viewing activity → Download all**. You see the whole list and can untick anything before it's added.
- Set the **status**. **Left midway** is for things you stopped and might come back to; Watchlog remembers the season, episode and time where you stopped.
- **I finished this episode** moves you to the next one (and to the next season when a season ends).
- Tag **moods** (Rainy-day comfort, Slow burns, …) and each mood becomes a shelf on the home screen.
- **Settings → Download backup** saves your whole list as a file now and then. The backup file is **not** locked, so keep it somewhere private.

## When the token expires

The sync pill turns to **Sync issue**. Make a new token exactly as in step 1. Then, **on each device**, open **Settings → More sync options → Replace token** and paste it. Your list and passphrase stay the same.

## Updating the app

The app's files live in the `watchlog` folder of the [GREATBONG/watchlog](https://github.com/GREATBONG/watchlog) repository. Any change pushed there is checked and published automatically within a couple of minutes. Each device picks up the new version the next time it opens Watchlog while online. Your list isn't touched.

---

## Privacy, plainly

- **No account, no tracking.** There's no Watchlog server, no analytics, no ads and no cookies.
- **Your list never leaves your devices unlocked.** Sync uploads one file, scrambled with AES-256 using a key made from your passphrase. GitHub stores it but can't read it.
- **What others can see:**
  - **GitHub** sees that your account keeps a scrambled file, how big it is, when it changes, and the IP address it's uploaded from.
  - **AniList, TVmaze and Wikipedia/Wikidata** see the words you type into *Add* (to find posters and episode lists), the title ID from a shared link, and your IP address. They don't get your list, your ratings or your notes, and the app sends them no cookies or referrer.
  - **Shared links** are read inside the app. The page address they arrive in is answered on your device, so even GitHub's web server doesn't see them.
  - **Your Netflix history file** is read on your device and never uploaded; only each title's name is looked up, the same as typing it into *Add*.
  - **Poster images** are downloaded once from those same sites and then kept on the device.
- **The app lock** works entirely on your device, through your browser's passkey support. Nothing about it is sent anywhere.
- **Want to hide your IP address too?** Use a VPN while using Watchlog.
- The page blocks connections to any site not on that short list, so even a bug couldn't send your data somewhere else.
- The public repository and the published app are anonymous: commits use GitHub's private no-reply address, not your email.

---

## For tinkering (optional)

To run Watchlog locally, install [Node.js](https://nodejs.org) and run, from the project folder:

```powershell
node dev/server.mjs
```

Then open `http://localhost:5173`. The test server includes a fake, in-memory GitHub for trying sync (open the browser console and run `localStorage.setItem('watchlog:apiBase', location.origin + '/__gh')`, then use any username, repository `watchlog-data` and token `test-token`). Port `5174` is a second "device" with separate storage.

Run the automated checks with:

```powershell
node --test "tests/*.test.mjs"
```
