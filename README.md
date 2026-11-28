# Airsoft Zero

A first-person airsoft game in the browser, with online matchmaking against real players.

- `airsoftzero.html` is the whole game (Three.js from a CDN, everything else inline).
- `server.js` serves the game page and runs matchmaking: quick play and ranked queues, plus private rooms with 4-letter codes.

## How online play works

1. Everyone opens the game from the server's address, for example `https://airsoft-zero.onrender.com`.
2. In the menu, open **Matchmaking**, type a callsign and press **Find match**, or create or join a private room.
3. The server groups players into a match, balances the two teams by rating and picks the player with the best connection to the server as host.
4. The host's browser runs the bots, BB physics and hit detection. Every other player sends their movement and shots to the host, and gets back the bots and the hits. AI fills any empty slots.

## Voice chat

Online matches have open-mic voice chat. The browser asks for the microphone when a match starts.

- Your teammates hear you all the time over the radio, wherever they are.
- Enemies hear your voice only within about 15 m, from your direction.
- Press **M** to mute yourself. Players who are talking glow on the roster.
- To turn voice off, go to **Matchmaking → Voice chat → Off**.

Voice needs the game opened over **https** (like your Render address) or **localhost**. Browsers block the microphone on plain `http://192.168…` addresses, so friends on your Wi-Fi can hear others but can't talk unless they use the https link.

Audio goes directly between players' browsers using WebRTC. A free Google STUN server helps them find each other. A few strict networks, such as some school or work Wi-Fi and some mobile hotspots, block direct connections. For those, add a TURN relay by setting `TURN_URL`, `TURN_USER` and `TURN_PASS` on the server. In Render these go under **Environment**. Metered.ca has a free tier.

There are some limits:

- If the host closes their tab, the match ends for everyone. If anyone else leaves, AI takes their slot.
- Keep the host's tab in the foreground. Browsers slow down background tabs, which slows the match for everyone.
- Ratings are stored in each player's browser, so they aren't protected against cheating. That's fine with friends, but not for a public ladder.

Online play doesn't work inside a claude.ai artifact page, because those pages block network connections. Open the game from your server's address instead.

## Play on your own computer or home network

You need Node.js 18 or newer.

```
npm install
npm start
```

Open http://localhost:8080 in two browser windows to try a match against yourself.

Friends on the same Wi-Fi can join too. Find your computer's local IP address (on a Mac: System Settings → Wi-Fi → Details), and have them open `http://YOUR-IP:8080`. The Server box in the Matchmaking tab fills itself in. Voice chat needs https, so on these addresses friends can listen but not talk.

## Put it online for anyone to join (Render, free tier)

1. Put this folder in a GitHub repository. Include `airsoftzero.html`, `server.js` and `package.json`, but not `node_modules`.
2. Sign in at https://render.com and choose **New → Web Service**, then pick the repository.
3. Use these settings:
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: **Free**
4. Create the service. When it's live, Render gives you an address like `https://airsoft-zero-xxxx.onrender.com`. Share that address. Players open it and press **Find match**.

On the free tier the server goes to sleep after 15 minutes without visitors. The first visit after that takes about a minute to load. Paid tiers stay awake.

Other hosts that support WebSockets work the same way, for example Railway or Fly.io. Run `npm start`, and the server listens on the `PORT` the host provides.

## Checking the server

`/health` returns the number of connected players and open matches, for example `{"ok":true,"online":3,"rooms":1}`.
