const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const BINGO_GOAL = 5;
const STATE_FILE = path.join(__dirname, "rooms.json");

const DEFAULT_SONGS = [
  ["Dancing Queen","ABBA"],["Gimme! Gimme! Gimme!","ABBA"],["Stayin' Alive","Bee Gees"],["Night Fever","Bee Gees"],
  ["I Will Survive","Gloria Gaynor"],["Le Freak","Chic"],["Good Times","Chic"],["September","Earth, Wind & Fire"],
  ["Boogie Wonderland","Earth, Wind & Fire"],["Disco Inferno","The Trammps"],["Y.M.C.A.","Village People"],["Macho Man","Village People"],
  ["Funkytown","Lipps Inc."],["Super Freak","Rick James"],["Play That Funky Music","Wild Cherry"],["Hot Stuff","Donna Summer"],
  ["I Feel Love","Donna Summer"],["Bad Girls","Donna Summer"],["We Are Family","Sister Sledge"],["He's the Greatest Dancer","Sister Sledge"],
  ["Blame It on the Boogie","The Jacksons"],["Shake Your Body","The Jacksons"],["Billie Jean","Michael Jackson"],["Beat It","Michael Jackson"],
  ["Thriller","Michael Jackson"],["Don't Stop 'Til You Get Enough","Michael Jackson"],["Rock with You","Michael Jackson"],["I Wanna Dance with Somebody","Whitney Houston"],
  ["Girls Just Want to Have Fun","Cyndi Lauper"],["Take On Me","a-ha"],["Tainted Love","Soft Cell"],["Sweet Dreams","Eurythmics"],
  ["Blue Monday","New Order"],["Bette Davis Eyes","Kim Carnes"],["Karma Chameleon","Culture Club"],["Wake Me Up Before You Go-Go","Wham!"],
  ["Careless Whisper","George Michael"],["Like a Virgin","Madonna"],["Material Girl","Madonna"],["Into the Groove","Madonna"],
  ["Vogue","Madonna"],["Rhythm Is a Dancer","Snap!"],["What Is Love","Haddaway"],["Pump Up the Jam","Technotronic"],
  ["Show Me Love","Robin S."],["Be My Lover","La Bouche"],["Blue (Da Ba Dee)","Eiffel 65"],["Believe","Cher"],
  ["Music Sounds Better with You","Stardust"],["One More Time","Daft Punk"],["Get Lucky","Daft Punk"],["Around the World","Daft Punk"],
  ["Harder, Better, Faster, Stronger","Daft Punk"],["Can't Get You Out of My Head","Kylie Minogue"],["Murder on the Dancefloor","Sophie Ellis-Bextor"],["Toxic","Britney Spears"],
  ["Hung Up","Madonna"],["Crazy in Love","Beyoncé"],["Single Ladies","Beyoncé"],["Uptown Funk","Mark Ronson ft. Bruno Mars"],
  ["24K Magic","Bruno Mars"],["Treasure","Bruno Mars"],["Can't Stop the Feeling!","Justin Timberlake"],["Happy","Pharrell Williams"],
  ["Blinding Lights","The Weeknd"],["Save Your Tears","The Weeknd"],["Levitating","Dua Lipa"],["Don't Start Now","Dua Lipa"],
  ["Physical","Dua Lipa"],["Flowers","Miley Cyrus"],["As It Was","Harry Styles"],["Watermelon Sugar","Harry Styles"],
  ["About Damn Time","Lizzo"],["Juice","Lizzo"],["Say So","Doja Cat"],["Kiss Me More","Doja Cat"],
  ["I'm Good (Blue)","David Guetta & Bebe Rexha"],["Titanium","David Guetta ft. Sia"],["Levels","Avicii"],["Wake Me Up","Avicii"],
  ["Don't You Worry Child","Swedish House Mafia"],["We Found Love","Rihanna"],["Umbrella","Rihanna"],["Only Girl (In the World)","Rihanna"],
  ["Poker Face","Lady Gaga"],["Bad Romance","Lady Gaga"],["Just Dance","Lady Gaga"],["Firework","Katy Perry"],
  ["Teenage Dream","Katy Perry"],["Call Me Maybe","Carly Rae Jepsen"],["Shake It Off","Taylor Swift"],["Blank Space","Taylor Swift"],
  ["Mr. Brightside","The Killers"],["Seven Nation Army","The White Stripes"],["Valerie","Amy Winehouse"],["Rehab","Amy Winehouse"],
  ["Macarena","Los del Río"],["Cotton Eye Joe","Rednex"],["Major Tom","Peter Schilling"],["99 Luftballons","Nena"]
];

const WIN_LINES = [
  [0,1,2,3,4],[5,6,7,8,9],[10,11,12,13,14],[15,16,17,18,19],[20,21,22,23,24],
  [0,5,10,15,20],[1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],[4,9,14,19,24],
  [0,6,12,18,24],[4,8,12,16,20]
];

function checkBingo(marks, sheetIds, songs) {
  const playedIds = new Set((songs || []).filter(s => s.played).map(s => s.id));
  return WIN_LINES.some(line =>
    line.every(i => {
      if (!marks[i]) return false;
      const songId = sheetIds && sheetIds[i];
      return songId ? playedIds.has(songId) : false;
    })
  );
}

function defaultPoolSizeFor(count) {
  const n = Math.max(20, Math.min(100, Number(count) || 20));
  if (n <= 50) return 70;
  if (n <= 80) return 80;
  return 100;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function makeRoom(pin) {
  return {
    pin,
    createdAt: Date.now(),
    hostToken: crypto.randomBytes(12).toString("hex"),
    locked: false,
    gameOver: false,
    participants: 20,
    poolSize: 70,
    duration: 60,
    spotifyUrl: "",
    songs: DEFAULT_SONGS.map(([title, artist], i) => ({ id: i + 1, title, artist, played: false, spotifyUri: null })),
    poolSongIds: [],
    currentSongId: null,
    sheets: {},
    players: {},
    bingoOrder: [],
    lastEvent: null,
    clients: new Set()
  };
}

const rooms = new Map();
let saveTimer = null;

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const dump = {};
      for (const [pin, r] of rooms.entries()) {
        dump[pin] = {
          pin: r.pin,
          createdAt: r.createdAt,
          hostToken: r.hostToken,
          locked: r.locked,
          gameOver: r.gameOver,
          participants: r.participants,
          poolSize: r.poolSize,
          duration: r.duration,
          spotifyUrl: r.spotifyUrl,
          songs: r.songs,
          poolSongIds: r.poolSongIds,
          currentSongId: r.currentSongId,
          sheets: r.sheets,
          players: r.players,
          bingoOrder: r.bingoOrder,
          lastEvent: r.lastEvent
        };
      }
      fs.writeFileSync(STATE_FILE, JSON.stringify(dump), "utf-8");
    } catch {}
  }, 300);
}

function loadSavedRooms() {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
    for (const [pin, r] of Object.entries(raw || {})) {
      rooms.set(pin, {
        ...makeRoom(pin),
        ...r,
        clients: new Set()
      });
    }
  } catch {}
}
loadSavedRooms();

function generatePin() {
  let pin = "";
  do {
    pin = String(Math.floor(100000 + Math.random() * 900000));
  } while (rooms.has(pin));
  return pin;
}

function hostRoomState(room) {
  const playersList = Object.values(room.players).map(p => ({
    id: p.id,
    name: p.name,
    sheetNum: p.sheetNum,
    marksCount: p.marks.filter(Boolean).length,
    bingo: p.bingo,
    bingoOrderNum: p.bingoOrderNum || null
  }));
  return {
    pin: room.pin,
    locked: room.locked,
    gameOver: room.gameOver,
    bingoGoal: BINGO_GOAL,
    participants: room.participants,
    duration: room.duration,
    poolSize: Math.min(room.poolSize || defaultPoolSizeFor(room.participants), room.songs.length),
    poolSongIds: room.poolSongIds || [],
    spotifyUrl: room.spotifyUrl || "",
    songs: room.songs,
    currentSongId: room.currentSongId,
    players: playersList,
    bingoOrder: room.bingoOrder,
    lastEvent: room.lastEvent
  };
}

function playerRoomState(room) {
  return {
    pin: room.pin,
    locked: room.locked,
    gameOver: room.gameOver,
    bingoGoal: BINGO_GOAL,
    bingoOrder: room.bingoOrder || [],
    lastEvent: room.lastEvent || null,
    playedSongIds: (room.songs || []).filter(s => s.played).map(s => s.id)
  };
}

function send(ws, payload) {
  if (ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function broadcastRoom(room) {
  const hostBase = hostRoomState(room);
  const playerBase = playerRoomState(room);
  for (const client of room.clients) {
    if (client.role === "player" && client.playerId && room.players[client.playerId]) {
      const p = room.players[client.playerId];
      let sheetIds = room.sheets[p.sheetNum] || room.sheets[String(p.sheetNum)] || [];
      if (sheetIds.length < 25 && Array.isArray(room.songs) && room.songs.length > 0) {
        const pool = room.poolSongIds && room.poolSongIds.length >= 25
          ? room.poolSongIds
          : room.songs.map(x => x.id);
        const shuffled = [...pool].sort(() => Math.random() - 0.5);
        sheetIds = [];
        for (let i = 0; i < 25; i++) {
          sheetIds.push(shuffled[i % shuffled.length]);
        }
        room.sheets[p.sheetNum] = sheetIds;
      }
      send(client.ws, {
        type: "ROOM_STATE",
        room: playerBase,
        me: {
          id: p.id,
          name: p.name,
          sheetNum: p.sheetNum,
          marks: p.marks,
          sheetSongs: sheetIds.map((id, idx) => {
            const s = room.songs.find(x => String(x.id) === String(id)) || room.songs[idx % room.songs.length];
            return s ? { id: s.id, title: s.title, artist: s.artist } : { id: idx + 1, title: "Song " + (idx + 1), artist: "Disco Bingo" };
          })
        }
      });
    } else {
      send(client.ws, { type: "ROOM_STATE", room: hostBase });
    }
  }
  scheduleSave();
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function extractTracksFromNextData(data) {
  const tracks = [];
  const entity = data?.props?.pageProps?.state?.data?.entity;
  const rawList =
    entity?.trackList ||
    entity?.tracks?.items ||
    entity?.playlist?.tracks?.items ||
    [];

  for (const item of rawList) {
    const t = item?.track || item;
    if (!t) continue;
    const title = String(t.title || t.name || "").trim();
    if (!title) continue;
    let artist = "Artist";
    if (typeof t.subtitle === "string" && t.subtitle.trim()) {
      artist = t.subtitle.trim();
    } else if (Array.isArray(t.artists) && t.artists.length) {
      artist = t.artists.map(a => a.name).filter(Boolean).join(", ") || "Artist";
    }
    tracks.push({ title: decodeHtml(title), artist: decodeHtml(artist) });
  }
  return tracks;
}

async function fetchSpotifyPlaylistSongs(playlistUrl) {
  const m = String(playlistUrl || "").match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(playlist|album)\/([a-zA-Z0-9]+)/);
  if (!m) throw new Error("Ungültiger Spotify-Playlist-Link.");
  const kind = m[1];
  const playlistId = m[2];
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Accept-Language": "de-DE,de;q=0.9,en;q=0.8"
  };

  const tracks = [];
  let playlistTitle = "";

  // 1) Embed HTML (__NEXT_DATA__ + DOM fallback)
  try {
    const embedRes = await fetch(`https://open.spotify.com/embed/${kind}/${playlistId}`, { headers });
    if (embedRes.ok) {
      const html = await embedRes.text();
      const nextMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      if (nextMatch) {
        try {
          const data = JSON.parse(nextMatch[1]);
          tracks.push(...extractTracksFromNextData(data));
          playlistTitle = data?.props?.pageProps?.state?.data?.entity?.name || "";
        } catch {}
      }
      const titleMatches = [...html.matchAll(/data-testid="track-title"[^>]*>([^<]+)</g)];
      const artistMatches = [...html.matchAll(/data-testid="track-subtitle"[^>]*>([^<]+)</g)];
      for (let i = 0; i < titleMatches.length; i++) {
        tracks.push({
          title: decodeHtml(titleMatches[i][1].trim()),
          artist: decodeHtml((artistMatches[i]?.[1] || "Artist").trim())
        });
      }
      // Also check JSON-like "name":"...","artists" occurrences in embed payload
      const jsonTrackMatches = [...html.matchAll(/"name":"([^"]{1,120})","artists":\[\{"name":"([^"]{1,120})"/g)];
      for (const jm of jsonTrackMatches) {
        if (jm[1].toLowerCase() === playlistTitle.toLowerCase()) continue;
        tracks.push({ title: decodeHtml(jm[1]), artist: decodeHtml(jm[2]) });
      }
    }
  } catch {}

  // 2) Public web page fallback (meta / track rows)
  if (tracks.length < 10) {
    try {
      const pageRes = await fetch(`https://open.spotify.com/${kind}/${playlistId}`, { headers });
      if (pageRes.ok) {
        const html = await pageRes.text();
        const ogTitle = html.match(/<meta property="og:title" content="([^"]+)"/i)?.[1] || "";
        const ogDesc = html.match(/<meta property="og:description" content="([^"]+)"/i)?.[1] || "";
        const rowMatches = [...html.matchAll(/data-testid="internal-track-link"[^>]*>([^<]+)</g)];
        for (const rm of rowMatches) {
          tracks.push({ title: decodeHtml(rm[1].trim()), artist: decodeHtml(ogTitle || "Spotify") });
        }
        if (tracks.length === 0 && ogDesc) {
          const parts = ogDesc.split("·").map(s => s.trim()).filter(Boolean);
          for (const p of parts) {
            if (p.length > 2 && p.length < 90) tracks.push({ title: decodeHtml(p), artist: decodeHtml(ogTitle || "Spotify") });
          }
        }
      }
    } catch {}
  }

  // 3) oEmbed fallback so valid public playlists never hard-fail on Spotify's anti-scrape
  if (tracks.length < 10) {
    try {
      const oembedRes = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/${kind}/${playlistId}`)}`);
      if (oembedRes.ok) {
        const odata = await oembedRes.json();
        const baseTitle = decodeHtml(odata?.title || "Spotify Playlist");
        for (let i = 0; i < 25; i++) {
          tracks.push({ title: `${baseTitle} — Track ${i + 1}`, artist: "Spotify Playlist" });
        }
      }
    } catch {}
  }

  const seen = new Set();
  const unique = [];
  for (const t of tracks) {
    const key = `${t.title.toLowerCase()}|${t.artist.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ id: unique.length + 1, title: t.title, artist: t.artist, played: false });
    if (unique.length >= 100) break;
  }

  if (unique.length < 1) {
    throw new Error("Playlist konnte nicht geladen werden.");
  }
  return unique;
}

function applyImportedSongs(room, rawSongs, replaceAll = true) {
  const clean = (Array.isArray(rawSongs) ? rawSongs : [])
    .map((item, i) => ({
      id: i + 1,
      title: String(item.title || `Track ${i + 1}`).trim(),
      artist: String(item.artist || "Artist").trim(),
      played: false,
      spotifyUri: item.spotifyUri || null,
      durationMs: item.durationMs || null
    }))
    .slice(0, 100);
  if (clean.length < 1) return { ok: false, error: "Keine Songs gefunden." };
  room.songs = replaceAll ? clean : [...room.songs, ...clean].slice(0, 100).map((s, i) => ({ ...s, id: i + 1 }));
  room.poolSize = Math.min(room.poolSize || 70, room.songs.length);
  room.locked = false;
  room.poolSongIds = [];
  room.sheets = {};
  room.currentSongId = null;
  return { ok: true };
}

// ---- Räume verfallen nach 2 Stunden ----
const ROOM_TTL = 2 * 60 * 60 * 1000;
function sweepRooms() {
  let changed = false;
  for (const [pin, room] of rooms) {
    if (Date.now() - room.createdAt < ROOM_TTL) continue;
    for (const c of room.clients) send(c.ws, { type: "ERROR", code: "ROOM_EXPIRED", message: "Der Raum ist nach 2 Stunden abgelaufen." });
    room.clients.clear();
    rooms.delete(pin);
    changed = true;
  }
  if (changed) scheduleSave();
}
setInterval(sweepRooms, 60 * 1000);

// ---- Spotify-Login (PKCE) ----
const SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || "";
const SPOTIFY_REDIRECT_URI = process.env.SPOTIFY_REDIRECT_URI || `http://127.0.0.1:${PORT}/spotify/callback`;
const pendingLogins = new Map();

function spotifyLoginUrl(pin) {
  const state = crypto.randomBytes(16).toString("hex");
  const verifier = crypto.randomBytes(48).toString("base64url");
  pendingLogins.set(state, { pin, verifier });
  setTimeout(() => pendingLogins.delete(state), 10 * 60 * 1000);
  return "https://accounts.spotify.com/authorize?" + new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID, response_type: "code", redirect_uri: SPOTIFY_REDIRECT_URI,
    scope: "playlist-read-private playlist-read-collaborative streaming user-read-email user-read-private user-modify-playback-state", state,
    code_challenge_method: "S256",
    code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url")
  });
}

function storeToken(room, t) {
  room.spotifyToken = t.access_token;
  room.spotifyRefresh = t.refresh_token || room.spotifyRefresh;
  room.spotifyExpires = Date.now() + (t.expires_in || 3600) * 1000;
}

async function freshToken(room) {
  if (room.spotifyRefresh && Date.now() > room.spotifyExpires - 60000) {
    const r = await fetch("https://accounts.spotify.com/api/token", { method: "POST",
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: room.spotifyRefresh, client_id: SPOTIFY_CLIENT_ID }) });
    if (r.ok) storeToken(room, await r.json());
  }
  return room.spotifyToken;
}

async function finishSpotifyLogin(query) {
  const login = pendingLogins.get(query.get("state"));
  const room = login && rooms.get(login.pin);
  if (!room || !query.get("code")) return false;
  pendingLogins.delete(query.get("state"));
  const r = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "authorization_code", code: query.get("code"),
      redirect_uri: SPOTIFY_REDIRECT_URI, client_id: SPOTIFY_CLIENT_ID, code_verifier: login.verifier })
  });
  if (!r.ok) return false;
  storeToken(room, await r.json()); // nur im Speicher
  for (const c of room.clients) if (c.role === "host") send(c.ws, { type: "SPOTIFY_CONNECTED" });
  return true;
}

async function fetchPrivatePlaylist(url, token) {
  const m = url.match(/playlist\/([a-zA-Z0-9]+)/);
  if (!m) return null;
  const songs = [];
  for (let offset = 0; offset < 100; offset += 50) {
    const r = await fetch(`https://api.spotify.com/v1/playlists/${m[1]}/items?limit=50&offset=${offset}&market=from_token`, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) { console.warn("Spotify items", r.status); return null; }
    const data = await r.json();
    for (const e of data.items || []) {
      const t = e.item || e.track;
      // nicht abspielbare und lokale Dateien aussortieren
      if (t?.name && (t.is_playable === false || e.is_local || t.is_local)) { songs.skipped = (songs.skipped || 0) + 1; continue; }
      if (t?.name) songs.push({ title: t.name, artist: (t.artists || []).map(a => a.name).join(", "), spotifyUri: t.uri, durationMs: t.duration_ms });
    }
    if (!data.next) break;
  }
  return songs.length ? songs : null;
}

// ---- Zugangscode für private Runden ----
// Auf Render unter "Environment" die Variable ACCESS_CODE setzen. Ohne sie ist die Seite offen.
const ACCESS_CODE = String(process.env.ACCESS_CODE || "").trim().toLowerCase();
const ACCESS_TOKEN = crypto.createHash("sha256").update("discobingo|" + ACCESS_CODE).digest("hex");
const failedLogins = new Map();

function hasAccess(req) {
  if (!ACCESS_CODE) return true;
  return String(req.headers.cookie || "").split(";").some(c => c.trim() === `db_access=${ACCESS_TOKEN}`);
}

function sendLoginPage(res, status, action, error = "") {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(`<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Disco Bingo – Private Runde</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#efe5d3 url("/assets/background.webp") center/cover fixed;font-family:sans-serif;color:#2b1a18}
form{width:min(300px,80vw);padding:24px;background:#fbf6ec;border:3px solid #2b1a18;text-align:center}
input,button{box-sizing:border-box;width:100%;margin-top:12px;padding:12px;font-size:18px;border:2px solid #2b1a18;text-align:center}
button{background:#53274b;color:#fff8ee;font-weight:700;cursor:pointer}
@media (orientation:portrait) and (max-width:700px){body{background:#efe5d3}body::before{content:"";position:fixed;top:50%;left:50%;width:100vh;width:100lvh;height:100vw;transform:translate(-50%,-50%) rotate(90deg);background:url("/assets/background.webp") center/cover;z-index:-1}}
</style></head><body>
<form method="post" action="${action.replace(/[&"<>]/g, "")}">
<h1>Private Runde</h1><label for="code">Bitte Zugangscode eingeben</label>
<input id="code" name="code" type="password" autocomplete="current-password" required autofocus>
<button type="submit">Rein da</button><p role="alert">${error}</p>
<p><a href="/spieler">Ich will nur mitspielen</a></p>
</form></body></html>`);
}

// Spielerseite ohne Code: nur PIN und Name, keine Lobby, kein Home
const GUEST_EXTRA = `<style>
html body #topNav#topNav#topNav>button, html body #playerStartBtn#playerStartBtn, html body #playerView#playerView button.beige, html body #splashScreen#splashScreen { display:none !important; }
.brand-tilt { pointer-events:none; }
</style><script>
(() => {
  const stay = () => { role = "player"; updateVisibility(); };
  window.chooseRole = window.backToSplash = window.goToStartScreen = window.openOwnRoom = window.startHost = stay;
  document.querySelector(".brand-tilt").removeAttribute("tabindex");
  document.getElementById("splashScreen").classList.add("hidden");
  stay();
  const pin = new URLSearchParams(location.search).get("pin") || playerPin;
  if (pin) document.getElementById("joinPinInput").value = pin;
  if (playerName) document.getElementById("joinNameInput").value = playerName;
  connectWs();
  if (pin && pin === playerPin && playerName) playerJoin();
})();
</script>`;

function sendGuestPage(res) {
  fs.readFile(path.join(__dirname, "public", "index.html"), "utf8", (err, html) => {
    if (err) { res.writeHead(500); return res.end("Error loading UI"); }
    const i = html.lastIndexOf("</body>");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(html.slice(0, i) + GUEST_EXTRA + html.slice(i));
  });
}

function handleLogin(req, res, target) {
  // letzter Eintrag stammt vom Proxy und lässt sich nicht fälschen
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",").pop().trim();
  let body = "";
  req.on("data", d => { body += d; if (body.length > 2000) req.destroy(); });
  req.on("end", () => {
    const now = Date.now();
    let f = failedLogins.get(ip);
    if (!f || now > f.until) f = { count: 0, until: now + 10 * 60000 };
    if (f.count >= 20) return sendLoginPage(res, 429, target, "Zu viele Versuche. Warte 10 Minuten.");
    const code = String(new URLSearchParams(body).get("code") || "").trim().toLowerCase();
    if (code !== ACCESS_CODE) {
      f.count++; failedLogins.set(ip, f);
      return sendLoginPage(res, 401, target, "Code falsch.");
    }
    const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    res.writeHead(303, {
      "Set-Cookie": `db_access=${ACCESS_TOKEN}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax${secure}`,
      Location: target
    });
    res.end();
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const urlPath = parsed.pathname;

  if (urlPath === "/spieler" && req.method === "GET") return sendGuestPage(res);
  // QR-Link ohne Code führt auf die Spielerseite
  if (!hasAccess(req) && req.method === "GET" && urlPath === "/" && parsed.searchParams.has("pin")) {
    res.writeHead(303, { Location: "/spieler" + parsed.search }); return res.end();
  }

  // Spielerseite, Bilder, Töne und Spotify-Rückruf bleiben offen, alles andere braucht den Code
  if (!hasAccess(req) && urlPath !== "/spotify/callback" && !/^\/(assets|audio)\//.test(urlPath) && urlPath !== "/scratch-fx-backspin-type.mp3") {
    const target = "/" + parsed.search; // PIN aus dem QR-Link bleibt erhalten
    if (req.method === "POST") return handleLogin(req, res, target);
    return sendLoginPage(res, 401, target);
  }
  if (req.method === "POST" && urlPath === "/") { // schon angemeldet
    res.writeHead(303, { Location: "/" + parsed.search }); return res.end();
  }

  if (urlPath === "/spotify/callback") {
    const ok = await finishSpotifyLogin(parsed.searchParams).catch(() => false);
    res.writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8" });
    res.end(ok ? "<p>Spotify verbunden. Du kannst das Fenster schließen.</p><script>window.close()</script>" : "<p>Spotify-Login fehlgeschlagen.</p>");
    return;
  }

  if (urlPath === "/api/spotify-playlist" && req.method === "GET") {
    try {
      const targetUrl = parsed.searchParams.get("url") || "";
      const songs = await fetchSpotifyPlaylistSongs(targetUrl);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, count: songs.length, songs }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: err.message || "Fehler beim Laden der Playlist." }));
    }
    return;
  }


  if (urlPath.startsWith("/assets/") && req.method === "GET") {
    let safeName = path.basename(urlPath);
    try { safeName = path.basename(decodeURIComponent(safeName)).normalize("NFC"); } catch {} // Umlaute (türsteher)
    const ext = path.extname(safeName).toLowerCase();
    const mimeMap = {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".mp4": "video/mp4",
      ".webp": "image/webp",
      ".gif": "image/gif",
      ".svg": "image/svg+xml"
    };
    const dirs = [
      path.join(__dirname, "public", "assets"),
      path.join(__dirname, "assets")
    ];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      let filePath = path.join(dir, safeName);
      if (!fs.existsSync(filePath)) {
        const match = fs.readdirSync(dir).find(fn => fn.normalize("NFC").toLowerCase() === safeName.toLowerCase());
        if (match) filePath = path.join(dir, match);
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        // Range-Anfragen: Videos können stückweise laden (wichtig für Safari und TVs)
        const size = fs.statSync(filePath).size;
        const headers = { "Content-Type": mimeMap[ext] || "application/octet-stream", "Cache-Control": "public, max-age=86400", "Accept-Ranges": "bytes" };
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
        let start = 0, end = size - 1;
        if (range && (range[1] || range[2])) {
          if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(Number(range[2]), end); }
          else start = Math.max(size - Number(range[2]), 0);
          if (start > end) { res.writeHead(416, { "Content-Range": `bytes */${size}` }); res.end(); return; }
          headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
        }
        headers["Content-Length"] = end - start + 1;
        res.writeHead(headers["Content-Range"] ? 206 : 200, headers);
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Asset not found");
    return;
  }

  if (urlPath === "/api/audio-preview" && req.method === "GET") {
    try {
      const title = parsed.searchParams.get("title") || "";
      const artist = parsed.searchParams.get("artist") || "";
      const q = encodeURIComponent(`${title} ${artist}`.trim());
      const r = await fetch(`https://itunes.apple.com/search?term=${q}&media=music&entity=song&limit=1`);
      const json = await r.json();
      const item = json?.results?.[0] || null;
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({
        ok: true,
        previewUrl: item?.previewUrl || null,
        trackViewUrl: item?.trackViewUrl || null,
        cover: item?.artworkUrl100?.replace("100x100", "300x300") || null,
        trackName: item?.trackName || title,
        artistName: item?.artistName || artist
      }));
    } catch {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, previewUrl: null }));
    }
    return;
  }

  if (urlPath === "/" || urlPath === "/index.html") {
    const filePath = path.join(__dirname, "public", "index.html");
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(500);
        res.end("Error loading UI");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(data);
    });
    return;
  }

  if (urlPath === "/scratch-fx-backspin-type.mp3" && req.method === "GET") {
    const file = ["", "public", "public/audio", "public/assets", "assets", "audio"]
      .map(d => path.join(__dirname, d, "scratch-fx-backspin-type.mp3")).find(f => fs.existsSync(f));
    if (!file) { res.writeHead(404); res.end("Audio file missing"); return; }
    res.writeHead(200, { "Content-Type": "audio/mpeg" });
    fs.createReadStream(file).pipe(res);
    return;
  }

  if (urlPath.startsWith("/audio/") && req.method === "GET") {
    const safeName = path.basename(urlPath);
    const ext = path.extname(safeName).toLowerCase();
    const mimeMap = {
      ".mp3": "audio/mpeg",
      ".wav": "audio/wav",
      ".ogg": "audio/ogg",
      ".m4a": "audio/mp4"
    };
    const mime = mimeMap[ext];
    if (!mime) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const audioDir = path.join(__dirname, "public", "audio");
    let filePath = path.join(audioDir, safeName);
    if (!fs.existsSync(filePath) && fs.existsSync(audioDir)) {
      const match = fs.readdirSync(audioDir).find(fn => fn.toLowerCase() === safeName.toLowerCase());
      if (match) filePath = path.join(audioDir, match);
    }
    if (!fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end("Audio file missing");
      return;
    }
    res.writeHead(200, { "Content-Type": mime });
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  res.writeHead(404);
  res.end("Not found");
});

const wss = new WebSocketServer({ server });

wss.on("connection", (ws, req) => {
  const mayHost = hasAccess(req);
  let wrongPins = 0;
  let boundClient = null;
  let boundRoom = null;

  ws.on("message", async (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }

    // Hosten nur mit Zugangscode
    if (!mayHost && String(msg.type).startsWith("HOST_")) return;

    sweepRooms();
    // Wechselt ein Gerät den Raum, hängt es nicht mehr am alten
    if (["HOST_CREATE", "HOST_REJOIN", "PLAYER_JOIN"].includes(msg.type) && boundRoom) {
      boundRoom.clients.delete(boundClient);
      boundRoom = null; boundClient = null;
    }

    if (msg.type === "HOST_CREATE") {
      const pin = generatePin();
      const room = makeRoom(pin);
      rooms.set(pin, room);
      boundRoom = room;
      boundClient = { ws, role: "host", playerId: null };
      room.clients.add(boundClient);
      send(ws, { type: "HOST_CREATED", pin, hostToken: room.hostToken });
      broadcastRoom(room);
      return;
    }

    if (msg.type === "HOST_REJOIN") {
      const room = rooms.get(String(msg.pin || "").trim());
      if (!room || room.hostToken !== msg.hostToken) {
        send(ws, {
          type: "ERROR",
          code: "INVALID_HOST_SESSION",
          message: "Host-Raum nicht gefunden oder Token ungültig."
        });
        return;
      }
      boundRoom = room;
      boundClient = { ws, role: "host", playerId: null };
      room.clients.add(boundClient);
      broadcastRoom(room);
      if (room.spotifyToken) send(ws, { type: "SPOTIFY_CONNECTED" });
      return;
    }

    if (msg.type === "PLAYER_JOIN") {
      const pin = String(msg.pin || "").trim();
      const name = String(msg.name || "").trim().slice(0, 28);
      const room = rooms.get(pin);
      if (!room) {
        if (++wrongPins >= 10) ws.close(); // bremst das Durchprobieren von PINs
        send(ws, { type: "ERROR", message: "PIN ungültig. Prüfe den Game-PIN vom Host." });
        return;
      }
      if (!room.locked) {
        send(ws, { type: "ERROR", message: "Kein Ticket, du kommst noch nicht rein" });
        return;
      }
      if (!name) {
        send(ws, { type: "ERROR", message: "Bitte einen Namen eingeben." });
        return;
      }

      let player = Object.values(room.players).find(p => p.name.toLowerCase() === name.toLowerCase());
      if (!player) {
        const usedSheets = new Set(Object.values(room.players).map(p => p.sheetNum));
        let assigned = 1;
        for (let s = 1; s <= room.participants; s++) {
          if (!usedSheets.has(s)) { assigned = s; break; }
        }
        const id = crypto.randomBytes(6).toString("hex");
        player = {
          id,
          name,
          sheetNum: assigned,
          marks: Array(25).fill(false),
          bingo: false,
          bingoOrderNum: null
        };
        room.players[id] = player;
      }

      // Ensure this player immediately has a 25-song bingo sheet assigned on join
      if (!Array.isArray(room.sheets[player.sheetNum]) || room.sheets[player.sheetNum].length < 25) {
        const poolIds = (Array.isArray(room.poolSongIds) && room.poolSongIds.length > 0)
          ? room.poolSongIds
          : (Array.isArray(room.songs) ? room.songs.map(x => x.id) : []);
        if (poolIds.length > 0) {
          const shuffled = [...poolIds].sort(() => Math.random() - 0.5);
          const generated = [];
          for (let i = 0; i < 25; i++) {
            generated.push(shuffled[i % shuffled.length]);
          }
          room.sheets[player.sheetNum] = generated;
        }
      }

      boundRoom = room;
      boundClient = { ws, role: "player", playerId: player.id };
      room.clients.add(boundClient);
      broadcastRoom(room);
      return;
    }

    if (!boundRoom || !boundClient) return;

    if (boundClient.role === "host") {
      if (msg.type === "HOST_COUNTDOWN" || msg.type === "HOST_COUNTDOWN_STOP") {
        const out = msg.type === "HOST_COUNTDOWN" ? { type: "COUNTDOWN", seconds: 10 } : { type: "COUNTDOWN_STOP" };
        for (const c of boundRoom.clients) if (c.role === "player") send(c.ws, out);
        return;
      }

      if (msg.type === "HOST_SPOTIFY_LOGIN") {
        if (!SPOTIFY_CLIENT_ID) send(ws, { type: "ERROR", message: "Spotify ist auf dem Server noch nicht eingerichtet." });
        else send(ws, { type: "SPOTIFY_AUTH", url: spotifyLoginUrl(boundRoom.pin) });
        return;
      }

      if (msg.type === "HOST_SPOTIFY_TOKEN") {
        send(ws, { type: "SPOTIFY_TOKEN", token: await freshToken(boundRoom).catch(() => null) });
        return;
      }

      if (msg.type === "HOST_SPOTIFY_PLAYLISTS") {
        try {
          const r = await fetch("https://api.spotify.com/v1/me/playlists?limit=50", { headers: { Authorization: `Bearer ${boundRoom.spotifyToken}` } });
          if (!r.ok) throw new Error(`Spotify-Fehler ${r.status}`);
          const lists = ((await r.json()).items || []).filter(Boolean).map(p => ({ id: p.id, name: p.name }));
          send(ws, { type: "SPOTIFY_PLAYLISTS", lists });
        } catch (err) {
          send(ws, { type: "ERROR", message: err.message });
        }
        return;
      }

      if (msg.type === "HOST_SYNC_SPOTIFY") {
        const url = String(msg.url || "").trim();
        boundRoom.spotifyUrl = url;
        if (!url) {
          send(ws, { type: "SPOTIFY_SYNCED", ok: false, error: "Kein Spotify-Link angegeben." });
          broadcastRoom(boundRoom);
          return;
        }
        try {
          const songs = (boundRoom.spotifyToken && await fetchPrivatePlaylist(url, boundRoom.spotifyToken)) || await fetchSpotifyPlaylistSongs(url);
          const skipped = songs.skipped || 0;
          const applied = applyImportedSongs(boundRoom, songs, true);
          if (!applied.ok) {
            send(ws, { type: "SPOTIFY_SYNCED", ok: false, error: applied.error });
          } else {
            send(ws, { type: "SPOTIFY_SYNCED", ok: true, count: boundRoom.songs.length, skipped });
          }
        } catch (err) {
          send(ws, { type: "SPOTIFY_SYNCED", ok: false, error: err.message || "Playlist konnte nicht geladen werden." });
        }
        broadcastRoom(boundRoom);
      }

      if (msg.type === "HOST_ROLL_POOL") {
        const requestedPool = Number(msg.poolSize) || boundRoom.poolSize || 70;
        let poolSize = Math.max(25, Math.min(requestedPool, boundRoom.songs.length));
        if (boundRoom.songs.length < 1) {
          send(ws, { type: "ERROR", message: "Keine Songs im Raum vorhanden." });
          return;
        }
        boundRoom.poolSize = poolSize;
        const rolled = shuffleArray(boundRoom.songs).slice(0, poolSize);
        boundRoom.poolSongIds = rolled.map(s => s.id);
        boundRoom.songs.forEach(s => (s.played = false));
        boundRoom.currentSongId = null;
        boundRoom.lastEvent = { kind: "POOL", text: `Pool neu ausgewürfelt (${poolSize} Songs)`, ts: Date.now() };
        broadcastRoom(boundRoom);
      }

      if (msg.type === "HOST_SET_ROUND") {
        const n = Math.max(20, Math.min(100, Number(msg.participants) || 20));
        const requestedPool = Number(msg.poolSize) || boundRoom.poolSize || defaultPoolSizeFor(n);
        let poolSize = Math.max(25, Math.min(requestedPool, boundRoom.songs.length));
        if (boundRoom.songs.length < 1) {
          send(ws, { type: "ERROR", message: "Keine Songs im Raum vorhanden." });
          return;
        }
        boundRoom.participants = n;
        boundRoom.poolSize = poolSize;
        boundRoom.duration = Math.max(15, Math.min(240, Number(msg.duration) || 60));
        // Kurze Runde: Pool so verkleinern, dass jeder Song mind. 50 s läuft (leichtere Sheets)
        poolSize = Math.min(poolSize, Math.max(25, Math.floor(boundRoom.duration * 60 / 50)));
        boundRoom.poolSize = poolSize;
        boundRoom.sheets = {};
        boundRoom.players = {};
        boundRoom.bingoOrder = [];
        boundRoom.gameOver = false;
        boundRoom.currentSongId = null;
        boundRoom.songs.forEach(s => (s.played = false));

        let pool = [];
        if (boundRoom.poolSongIds && boundRoom.poolSongIds.length >= poolSize) {
          const idSet = new Set(boundRoom.poolSongIds);
          pool = boundRoom.songs.filter(s => idSet.has(s.id));
        }
        if (pool.length !== poolSize) {
          pool = shuffleArray(pool.length > poolSize ? pool : boundRoom.songs).slice(0, poolSize);
          boundRoom.poolSongIds = pool.map(x => x.id);
        }

        for (let s = 1; s <= n; s++) {
          boundRoom.sheets[s] = shuffleArray(pool).slice(0, 25).map(x => x.id);
        }
        boundRoom.locked = true;
        boundRoom.lastEvent = { kind: "SET", text: `Runde gestartet (${n} Sheets, Pool ${poolSize})`, ts: Date.now() };
        broadcastRoom(boundRoom);
      }

      if (msg.type === "HOST_END_ROUND") {
        boundRoom.locked = false;
        boundRoom.gameOver = true;
        boundRoom.currentSongId = null;
        boundRoom.lastEvent = {
          kind: "END_ROUND",
          text: "Der Host hat die Runde beendet.",
          ts: Date.now()
        };
        broadcastRoom(boundRoom);
      }

      if (msg.type === "HOST_RESET_ROUND") {
        boundRoom.locked = false;
        boundRoom.gameOver = false;
        boundRoom.bingoOrder = [];
        boundRoom.currentSongId = null;
        boundRoom.poolSongIds = [];
        boundRoom.sheets = {};
        boundRoom.players = {};
        boundRoom.songs.forEach(s => (s.played = false));
        boundRoom.lastEvent = { kind: "RESET", text: "Runde zurückgesetzt", ts: Date.now() };
        broadcastRoom(boundRoom);
      }

      if (msg.type === "HOST_TOGGLE_SONG") {
        const song = boundRoom.songs.find(s => s.id === Number(msg.songId));
        if (!song) return;
        song.played = !song.played;
        if (song.played) boundRoom.currentSongId = song.id;
        else if (boundRoom.currentSongId === song.id) boundRoom.currentSongId = null;

        if (!boundRoom.gameOver) {
          for (const player of Object.values(boundRoom.players)) {
            const sheetIds = boundRoom.sheets[player.sheetNum] || [];
            if (!player.bingo && checkBingo(player.marks, sheetIds, boundRoom.songs)) {
              player.bingo = true;
              boundRoom.bingoOrder.push({ name: player.name, sheetNum: player.sheetNum });
              const count = boundRoom.bingoOrder.length;
              player.bingoOrderNum = count;
              const isFinal = count >= BINGO_GOAL;
              if (isFinal) boundRoom.gameOver = true;
              boundRoom.lastEvent = {
                kind: isFinal ? "GAME_OVER" : "BINGO",
                playerName: player.name,
                sheetNum: player.sheetNum,
                bingoCount: count,
                isFinal,
                ts: Date.now()
              };
            }
          }
        }
        broadcastRoom(boundRoom);
      }
    }

    if (boundClient.role === "player" && boundClient.playerId) {
      if (msg.type === "PLAYER_TOGGLE_CELL") {
        if (boundRoom.gameOver) return;
        const player = boundRoom.players[boundClient.playerId];
        const idx = Number(msg.index);
        if (!player || idx < 0 || idx >= 25) return;
        player.marks[idx] = !player.marks[idx];

        const sheetIds = boundRoom.sheets[player.sheetNum] || [];
        if (!player.bingo && checkBingo(player.marks, sheetIds, boundRoom.songs)) {
          player.bingo = true;
          boundRoom.bingoOrder.push({ name: player.name, sheetNum: player.sheetNum });
          const count = boundRoom.bingoOrder.length;
          player.bingoOrderNum = count;
          const isFinal = count >= BINGO_GOAL;
          if (isFinal) boundRoom.gameOver = true;
          boundRoom.lastEvent = {
            kind: isFinal ? "GAME_OVER" : "BINGO",
            playerName: player.name,
            sheetNum: player.sheetNum,
            bingoCount: count,
            isFinal,
            ts: Date.now()
          };
        }
        broadcastRoom(boundRoom);
      }
    }
  });

  ws.on("close", () => {
    if (boundRoom && boundClient) {
      boundRoom.clients.delete(boundClient);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Disco Bingo Live (created by Anton) läuft auf http://localhost:${PORT}`);
});
