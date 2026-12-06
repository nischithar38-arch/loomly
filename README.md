# Loomly: fashion store with an AI stylist

A complete small shop: product photos, search, categories, cart (saved in your browser) and an
**Outfit to Cart** AI feature. Brands, prices and checkout are fake (demo only).

## Run it (3 steps)
1. Install Node.js 18 or newer from https://nodejs.org (you already did this for REA).
2. Copy `.env.example` to `.env` and paste a key after `GEMINI_API_KEY=` (free: https://aistudio.google.com/apikey)
   or after `ANTHROPIC_API_KEY=` (paid: https://console.anthropic.com). If both are set, Gemini is used.
   The shop works without a key; only the AI button needs it. If Gemini says the model is not found, set `GEMINI_MODEL=` in `.env` to a current model name from Google's docs.
3. In this folder run:  `node server.js`   then open http://localhost:3000

Keep your key secret: only `server.js` reads it, it is never sent to the browser.

## Files
- `server.js`: tiny web server + the AI stylist (calls Gemini or Claude)
- `public/index.html`: the whole website (HTML, CSS, JavaScript)
- `public/products.json`: the 24 products. Edit this to sell something else!

## Photos
Photos load from loremflickr.com (random photos matching each keyword), so you need internet.
If a photo fails, the emoji shows instead. To use your own photos, put files in `public/` and change the `photo` field in `products.json` (for example `"photo": "shirt.jpg"`).
