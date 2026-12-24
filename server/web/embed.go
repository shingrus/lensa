// Package web embeds the browser map page so the server ships as one binary.
package web

import "embed"

//go:embed index.html app.js app.css style.json game.js play.js monster.js tower.js
var Files embed.FS
