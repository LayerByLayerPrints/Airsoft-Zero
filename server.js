// Airsoft Zero game server: serves the game page and runs online matchmaking.
//
// The server does three things:
//   1. Serves airsoftzero.html at / so players open the game from here.
//   2. Matchmaking: queues for each playlist, rating bands for ranked, and private rooms with 4-letter codes.
//   3. Relays game traffic inside a match. One player per match is the host: their browser runs the
//      authoritative simulation (bots, BB physics, hit registration) and everyone else sends to it.
//
// Run locally:  npm install && npm start   then open http://localhost:8080 in two windows.

'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 8080;
const GAME_FILE = path.resolve(__dirname, process.env.GAME_FILE || 'airsoftzero.html');
const MAPS = ['lumber', 'woods', 'village', 'desert', 'warehouse', 'killhouse', 'office', 'garage', 'quarry', 'junkyard', 'swamp', 'farm', 'rail', 'bunkers'];
// game modes a room host can pick: players per side
const ROOM_MODES = { '1v1': 1, '4v4': 4, '5v5': 5, '8v8': 8 };
// min: players needed before a match starts forming; max: players per match; team: slots per side (AI fills the rest);
// form: seconds to wait for more players once the minimum is reached
const PLAYLISTS = {
  quick: { name: 'Quick play', min: 2, max: 8, team: 4, form: 8, ranked: false },
  ranked: { name: 'Ranked', min: 2, max: 10, team: 5, form: 12, ranked: true },
  big: { name: 'Big battle', min: 2, max: 24, team: 12, form: 15, ranked: false },
  duel: { name: '1v1 Duel', min: 2, max: 2, team: 1, form: 0, ranked: true }
};
const MAX_ROOM = 10;
// Voice chat connects players' browsers directly. A few strict networks need a TURN relay for that; set
// TURN_URL, TURN_USER and TURN_PASS to use one (for example from metered.ca or a self-hosted coturn).
const ICE = process.env.TURN_URL ? [{ urls: process.env.TURN_URL, username: process.env.TURN_USER || '', credential: process.env.TURN_PASS || '' }] : [];

/* ---------- web page ---------- */
// airsoftzero.html is written as page content without <html>/<head>; wrap it into a full document here
function pageHtml() {
  const src = fs.readFileSync(GAME_FILE, 'utf8');
  const cut = src.indexOf('</style>') + '</style>'.length;
  const head = src.slice(0, cut), body = src.slice(cut);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><script>window.AZ_HOSTED = 1;</script>${head}</head><body>${body}</body></html>`;
}
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html') {
    let html;
    try { html = pageHtml(); } catch (e) { res.writeHead(500, { 'content-type': 'text/plain' }); res.end('Game file not found: ' + GAME_FILE); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(html);
  } else if (url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, online: clients.size, rooms: rooms.size }));
  } else {
    res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found');
  }
});

/* ---------- players ---------- */
const wss = new WebSocketServer({ server, maxPayload: 32 * 1024 });
const clients = new Map();
const queues = { quick: [], ranked: [], big: [], duel: [] };
const forming = { quick: 0, ranked: 0, big: 0, duel: 0 };
const rooms = new Map();
let nextId = 1;

// Voice goes through the server so it works on any network. Everyone in the same party or match hears it;
// the game decides who hears what (team radio, enemies only up close). Capped at about 40 KB/s per talker.
function voiceRelay(c, raw) {
  const room = c.room; if (!room || raw.length < 8 || raw.length > 4096) return;
  c.vb = (c.vb || 0) + raw.length; if (c.vb > 40000) return;
  const out = Buffer.allocUnsafe(raw.length + 2); out[0] = (c.id >> 8) & 255; out[1] = c.id & 255; raw.copy(out, 2);
  for (const p of room.players) if (p !== c && p.ws.readyState === 1) p.ws.send(out, { binary: true });
}
const send = (c, m) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(m)); };
const cleanName = s => String(s || '').replace(/[<>&"'`]/g, '').trim().slice(0, 16) || 'Operator';

wss.on('connection', ws => {
  const c = { id: nextId++, ws, name: 'Operator', rating: 1000, room: null, queue: null, queuedAt: 0, rtt: 150, alive: true, pingAt: 0, msgs: 0 };
  clients.set(c.id, c);
  send(c, { t: 'welcome', id: c.id, online: clients.size, ice: ICE });
  ws.on('pong', () => { c.alive = true; c.rtt = Date.now() - c.pingAt; });
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return voiceRelay(c, raw);
    if (++c.msgs > 400) return; // flood guard, reset every second
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m && typeof m.t === 'string') handle(c, m);
  });
  ws.on('close', () => drop(c));
  ws.on('error', () => {});
});

function handle(c, m) {
  switch (m.t) {
    case 'hello':
      c.name = cleanName(m.name);
      c.rating = Math.max(0, Math.min(4000, Math.round(Number(m.rating) || 1000)));
      c.kit = typeof m.kit === 'string' ? m.kit.slice(0, 12) : 'aeg';
      break;
    case 'queue': {
      if (!PLAYLISTS[m.playlist]) return send(c, { t: 'error', msg: 'Unknown playlist.' });
      leaveRoom(c); unqueue(c);
      c.queue = m.playlist; c.queuedAt = Date.now(); queues[m.playlist].push(c);
      break;
    }
    case 'unqueue': unqueue(c); break;
    case 'create': {
      unqueue(c); leaveRoom(c);
      const room = newRoom([c], 'private'); room.host = c; room.owner = c; room.mode = '4v4';
      roomUpdate(room);
      break;
    }
    case 'join': {
      const room = rooms.get(String(m.code || '').toUpperCase());
      if (!room || room.kind !== 'private') return send(c, { t: 'error', msg: 'No room with that code.' });
      if (room.state !== 'lobby') return send(c, { t: 'error', msg: 'That match has already started.' });
      if (room.players.length >= MAX_ROOM) return send(c, { t: 'error', msg: 'That room is full.' });
      unqueue(c); leaveRoom(c);
      room.players.push(c); c.room = room;
      roomUpdate(room);
      break;
    }
    case 'roomMode': {
      const room = c.room;
      if (!room || room.kind !== 'private' || room.owner !== c || room.state !== 'lobby' || !ROOM_MODES[m.mode]) return;
      room.mode = m.mode; roomUpdate(room);
      break;
    }
    case 'startRoom': {
      const room = c.room;
      if (!room || room.kind !== 'private' || room.state !== 'lobby' || room.owner !== c) return;
      const size = ROOM_MODES[room.mode] || 4;
      if (room.mode === '1v1' && room.players.length !== 2) return send(c, { t: 'error', msg: 'A 1v1 needs exactly 2 players in the room.' });
      if (room.players.length > size * 2) return send(c, { t: 'error', msg: `Too many players for ${room.mode}. Pick a bigger mode.` });
      startMatch(room, { name: `Private ${room.mode}`, team: size, ranked: false });
      break;
    }
    case 'leaveRoom': leaveRoom(c); break;
    case 'kick': {
      const room = c.room;
      if (!room || room.kind !== 'private' || room.owner !== c || room.state !== 'lobby') return;
      const t = room.players.find(p => p.id === m.id); if (!t || t === c) return;
      leaveRoom(t); send(t, { t: 'kicked', by: c.name });
      break;
    }
    case 'relay': {
      const room = c.room;
      if (!room || room.state !== 'play' || !m.d) return;
      const out = JSON.stringify({ t: 'relay', from: c.id, d: m.d });
      if (m.to === 'host') { if (room.host !== c && room.host.ws.readyState === 1) room.host.ws.send(out); }
      else if (typeof m.to === 'number') { const p = room.players.find(p => p.id === m.to); if (p && p !== c && p.ws.readyState === 1) p.ws.send(out); }
      else for (const p of room.players) if (p !== c && p.ws.readyState === 1) p.ws.send(out);
      break;
    }
    case 'over': {
      const room = c.room;
      if (room && room.host === c) {
        // a party goes back to its lobby together; a matchmade room breaks up
        if (room.kind === 'private') { room.state = 'lobby'; roomUpdate(room); }
        else { room.state = 'done'; for (const p of room.players) p.room = null; rooms.delete(room.code); }
      }
      break;
    }
  }
}

/* ---------- rooms ---------- */
function code4() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  let s; do { s = ''; for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)]; } while (rooms.has(s));
  return s;
}
function newRoom(players, kind) {
  const room = { code: code4(), kind, players: [...players], host: players[0], state: 'lobby' };
  for (const p of players) p.room = room;
  rooms.set(room.code, room);
  return room;
}
function roomUpdate(room) {
  const msg = { t: 'room', code: room.code, mode: room.mode || '4v4', host: (room.owner || room.host).id, players: room.players.map(p => ({ id: p.id, name: p.name, rating: p.rating })) };
  for (const p of room.players) send(p, msg);
}
// split players into two teams with close total rating, pick the best-connected player as host, pick a field
function startMatch(room, pl) {
  const team = new Map();
  if (pl.ranked || pl.team === 1) {
    const sorted = [...room.players].sort((a, b) => b.rating - a.rating), sum = [0, 0], count = [0, 0];
    for (const p of sorted) { const t = count[0] >= pl.team ? 1 : count[1] >= pl.team ? 0 : (sum[0] <= sum[1] ? 0 : 1); team.set(p, t); sum[t] += p.rating; count[t]++; }
  } else room.players.forEach((p, i) => team.set(p, i < pl.team ? 0 : 1));
  room.host = room.players.reduce((a, b) => (b.rtt < a.rtt ? b : a));
  room.state = 'play';
  const map = MAPS[Math.floor(Math.random() * MAPS.length)];
  const players = room.players.map(p => ({ id: p.id, name: p.name, rating: p.rating, team: team.get(p), kit: p.kit || 'aeg' }));
  for (const p of room.players) send(p, { t: 'match', code: room.code, you: p.id, host: room.host.id, playlist: pl.name, ranked: pl.ranked, team: pl.team, map, players });
  console.log(`match ${room.code}: ${pl.name}, ${players.length} players, host ${room.host.name}`);
}
function leaveRoom(c) {
  const room = c.room; if (!room) return;
  c.room = null;
  room.players = room.players.filter(p => p !== c);
  if (!room.players.length) { rooms.delete(room.code); return; }
  if (room.owner === c) room.owner = room.players[0];
  if (room.state === 'play') {
    if (room.host === c) {
      // the host's browser was running the match, so it cannot continue; a party stays together in its lobby
      for (const p of room.players) send(p, { t: 'hostLeft' });
      if (room.kind === 'private') { room.state = 'lobby'; room.host = room.owner; roomUpdate(room); }
      else { for (const p of room.players) p.room = null; rooms.delete(room.code); }
    } else for (const p of room.players) send(p, { t: 'left', id: c.id, name: c.name });
  } else {
    if (room.host === c) room.host = room.owner || room.players[0];
    roomUpdate(room);
  }
}
function unqueue(c) {
  if (!c.queue) return;
  queues[c.queue] = queues[c.queue].filter(p => p !== c);
  c.queue = null;
}
function drop(c) { unqueue(c); leaveRoom(c); clients.delete(c.id); }

/* ---------- matchmaking loop ---------- */
setInterval(() => {
  const now = Date.now();
  for (const key of Object.keys(queues)) {
    const pl = PLAYLISTS[key];
    let q = queues[key] = queues[key].filter(c => c.ws.readyState === 1);
    let group = null;
    if (q.length >= pl.min) {
      if (pl.ranked) {
        // ranked: start from whoever has waited longest and widen the rating band the longer they wait
        const anchor = q[0], band = 100 + 15 * (now - anchor.queuedAt) / 1000;
        group = q.filter(c => Math.abs(c.rating - anchor.rating) <= band).slice(0, pl.max);
        if (group.length < pl.min) group = null;
      } else group = q.slice(0, pl.max);
    }
    if (group) {
      if (!forming[key]) forming[key] = now + pl.form * 1000;
      if (group.length >= pl.max || now >= forming[key]) {
        forming[key] = 0;
        queues[key] = q.filter(c => !group.includes(c));
        for (const c of group) c.queue = null;
        startMatch(newRoom(group, key), pl);
        q = queues[key];
      }
    } else forming[key] = 0;
    for (const c of q) send(c, { t: 'queue', playlist: key, searching: q.length, online: clients.size, startsIn: forming[key] ? Math.max(0, Math.ceil((forming[key] - now) / 1000)) : null, waited: Math.floor((now - c.queuedAt) / 1000) });
  }
  for (const c of clients.values()) { c.msgs = 0; c.vb = 0; }
}, 1000);

// drop connections that stop answering pings
setInterval(() => {
  for (const c of clients.values()) {
    if (!c.alive) { c.ws.terminate(); continue; }
    c.alive = false; c.pingAt = Date.now();
    try { c.ws.ping(); } catch (e) {}
  }
}, 5000);

server.listen(PORT, () => console.log(`Airsoft Zero server on http://localhost:${PORT}`));
