# Airsoft Zero

A first-person airsoft game in the browser, with online matchmaking against real players.

- `airsoftzero.html` is the whole game (Three.js from a CDN, everything else inline).
- `server.js` serves the game page and runs matchmaking: quick play and ranked queues, plus private rooms with 4-letter codes.

## How online play works

1. Everyone opens the game from the server's address, for example `https://airsoft-zero.onrender.com`.
2. In the menu, open **Matchmaking**, type a callsign and press **Find match**, or create or join a private room.
3. The server groups players into a match, balances the two teams by rating and picks the player with the best connection to the server as host.
4. The host's browser runs the bots, BB physics and hit detection. Every other player sends their movement and shots to the host, and gets back the bots and the hits. AI fills any empty slots.

## Voice chat and parties

Voice is open mic, both in matches and in a party, including while you sit on the home screen. The browser asks for the microphone the first time.

- In a party, everyone in it hears everyone.
- In a match, your team hears you all the time over the radio.
- Enemies hear your voice only within about 15 m, from your direction.
- Press **M** to mute yourself. The party bar on the home screen has a Mute button too.
- To turn voice off, go to **Matchmaking → Voice chat → Off**.

Voice is carried by the game server itself, so it works on any network that can play. No extra relay or settings are needed. It uses about 16 KB/s per person while they're talking, and nothing while they're quiet.

Voice needs the game opened over **https** (like your Render address) or **localhost**. Browsers block the microphone on plain `http://192.168…` addresses, so friends on your Wi-Fi can hear others but can't talk unless they use the https link.

**Parties:** **Create private room** starts a party, and friends join with its 4-letter code. The party stays together between matches. Its leader picks the game mode (1v1, 4v4, 5v5 or 8v8), starts matches and can kick people, and the first people to join play on the leader's side, with AI filling the empty slots. **Back to menu** keeps you in the party; **Leave party** takes you out.

## Friends

Every player has a permanent 8-character friend code (shown under **Online → Friends**), kept in their browser.

- **Add a friend** by typing their code, or press **Add friend** next to someone in your party lobby. They get a request to accept or decline. A request to someone who is offline waits on the server until they next connect (it is lost if the server restarts).
- **The list shows** whether each friend is offline, online, in a party, searching for a match, or in a match.
- **Invite** an online friend and they get a pop-up with a Join button. If you are not in a party yet, inviting starts one.
- **Join** a friend who is sitting in a party lobby straight from your list.

The friends list itself is saved in each player's browser; the server only tracks who is online and passes requests and invites along. The game connects to the server when it opens so friends can see you online.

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
