# HomeSweetHome

A shared home for a household: chores, a calendar, meals, money and notes.

- **People.** Sign up with an email link, start a household and invite others. Children join with a link, need no email, and get a simpler view.
- **Chores.** Give a chore to one person, several or everyone. Others are asked first and can say no. Chores can repeat, and can be for adults only.
- **Calendar.** The whole week in one list, and the month, with times when something has one. Dated notes show up too. The Today page has a timeline of the day.
- **Backlog.** Anything without a day waits here until someone takes it or plans it.
- **Food.** Dinners for the week, whose ingredients go to a shared shopping list sorted by aisle.
- **Money.** A shared monthly budget, bills to pay, and costs split between adults. Children never see it.
- **Notes.** Lists shared with everyone, one person or nobody, with days, flags and urgency.

Scanning receipts and bills is not built yet.

## Try it on your computer

You need Node 22 or newer.

```
npm install
npm run dev
```

Open http://localhost:5173, or the "Network" address it prints on a phone in the same network. There is no sign-in while developing: pick who you are, or type a name to join. Anyone in the same network can do that too, so keep real data out of networks you do not trust. The real app (below) always asks for sign-in; without an email service, it prints the sign-in links in the terminal.

## Run it for real

You need a server with Docker, a domain name with HTTPS, and an email account that can send mail over SMTP.

```
cp .env.example .env    # then fill it in
docker compose up -d --build
```

The app listens on port 3000 of the server itself. Put a reverse proxy that handles HTTPS in front of it, for example Caddy:

```
home.example.com {
  reverse_proxy localhost:3000
}
```

Everything is stored in one SQLite database in the `data` volume. To back it up while the app runs:

```
docker compose exec app node -e "require('better-sqlite3')('/data/household.db').backup('/data/backup.db')"
docker compose cp app:/data/backup.db .
```

## Working on it

| Command | What it does |
| --- | --- |
| `npm test` | Server and calendar tests |
| `npm run typecheck` | TypeScript |
| `npm run test:browser` | Walks through the app in Chromium. Run `npx playwright-core install chromium` once first, or set `CHROMIUM_PATH`. Set `SCREENSHOTS=folder` to keep pictures. |

`server/` is the API (Hono and SQLite), `web/` the app (React), and `shared/` the types and calendar rules both use. What each person may see and change is decided in `server/`, never only on the screen.
