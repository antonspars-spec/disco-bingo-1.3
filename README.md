# Disco Bingo — GitHub-Anleitung

## Ordnerstruktur im Repository
Lege die Dateien exakt so ab:

```text
dein-repo/
├── package.json
├── server.js
└── public/
    ├── index.html
    ├── assets/
    │   ├── dj.png
    │   ├── kugl.png
    │   ├── schwoofen.png
    │   ├── suchen.png
    │   └── reklame.png
    └── audio/
        ├── midnight_jackpot.mp3
        └── winning_hand.mp3
```

## Schritte für GitHub & Deploy
1. Entpacke `disco-bingo-github-final.zip` und lade `package.json`, `server.js` und `public/index.html` in dein Repository hoch.
2. Lege deine 5 Bilder unter `public/assets/` ab (`dj.png`, `kugl.png`, `schwoofen.png`, `suchen.png`, `reklame.png`).
3. Lege deine Audio-Dateien unter `public/audio/` ab (`midnight_jackpot.mp3`, `winning_hand.mp3`).
4. Commit pushen, Deploy neu starten und im Browser einen Hard-Reload (`Strg+Shift+R` / `Cmd+Shift+R`) machen.
