# runtrace.dev

Trace's website: one page of plain files in `public`, with no build step. To see it, run
`python3 -m http.server -d website/public 8000` and open `http://localhost:8000`.

The clips in `public/clips` are silent recordings of Trace testing a changed copy of `scripts/demo-shop.mjs`. Each has a `.webp` of the same name,
shown until it plays.

Cloudflare tells browsers to keep files for four hours. After a change to `site.css` or `site.js`, run `node scripts/docs-check.mjs`: it gives
the new address to put in `index.html`. Give a changed clip or picture a new name.

## Put it online

It runs on any server with Docker, through a Cloudflare Tunnel, so it opens no ports.

1. In Cloudflare, under **Networking > Tunnels**, create a tunnel and copy its token, the long text that starts with `eyJ`. Don't run the
   command it shows.
2. On the server:

   ```sh
   sudo git clone --depth 1 https://github.com/hiroksarker/trace.git /opt/runtrace
   sudo /opt/runtrace/website/server/setup.sh
   ```

3. In the tunnel, add a route of type **Published application** for `runtrace.dev`, with the service URL `http://site:80`. Do the same for
   `www.runtrace.dev`, which leads to the first.

Where Docker is rootless, own the folder yourself and leave out `sudo` before `setup.sh`.

**Update it:** run `setup.sh` again. **Take it down:** `docker compose down` in `/opt/runtrace/website/server`.
