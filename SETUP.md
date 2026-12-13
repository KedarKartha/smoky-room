# Putting Smoky Room online

The game is a plain website: `index.html`, `game.js`, `sim.js`, `config.js`, `rooms.json` and
the `lib` folder. Results go to a Google Sheet you own.

## 1. Make the results sheet (about 5 minutes)

Use your personal Google account. School accounts often aren't allowed to make a public web app.

1. Create a new Google Sheet, for example "Smoky Room results".
2. **Extensions → Apps Script.** Delete what's there and paste in all of `apps_script.gs`. Save.
3. **Deploy → New deployment.** Click the gear next to "Select type" and choose **Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone**
4. Click **Deploy**. Google asks you to authorize it: choose your account, then **Advanced →
   Go to (project name) → Allow**. It's your own script, writing only to your own sheet.
5. Copy the **Web app URL** (it ends in `/exec`). Open it in a browser tab: it should say
   "The Smoky Room results sheet is working."
6. Paste the URL into `config.js`: `export const SHEET_URL = "https://script.google.com/.../exec";`

Anyone with that URL could add rows, so keep it out of chats and posts. It's only inside the game.

## 2. Put the site online

The project uses GitHub Pages (free). `scripts/publish_web.py` makes a clean copy of the site
and pushes it to a public repository called `smoky-room`, then turns on Pages. The address is
`https://<your-github-name>.github.io/smoky-room/`.

To update the game later, run the script again.

## 3. Before sending the link

- Open the link on one school Chromebook. If the school blocks it, `github.io` may need to be
  allowed, or friends can play at home.
- Play a full flight and check a row appears in the sheet.
- Each browser gets its own random player number. Playing again in the same browser continues
  where that player stopped.

## Getting the data into the project

In the sheet: **File → Download → Comma-separated values**, then save it as
`outputs/friends/web_flights.csv`. If someone's results didn't send, they can press
"Show a backup code" on the last screen and send you that text instead.
