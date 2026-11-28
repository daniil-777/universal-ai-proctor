# Versioned browser releases

The full Cueveris site serves document processing and the browser app over its existing HTTPS origin. The Caddy proxy serves the versioned index, hashed JavaScript and same-origin document readers. The original app continues handling API calls, reports and media. Open tabs can request earlier hashed chunks. The backend, embedding service, account storage and in-memory guidance sessions keep running through a browser cutover.

Build with Node 24 from a clean, tagged checkout. Install the handwriting pack before building for production. The semantic model installer verifies its pinned files during the frontend build. Both installers accept a local model cache for offline builds. The release packer requires Python 3.11 or newer.

```sh
npm ci --prefix packages/document-intelligence
npm ci --prefix frontend
node packages/document-intelligence/scripts/install-handwriting-pack.mjs
npm run build --prefix packages/document-intelligence
npm run build --prefix frontend
python3 deployment/oracle/document-browser.py pack /tmp/cueveris-web.tar.gz --tag "$release_tag"
```

Transfer the archive and the two files `document-browser.py` and `document-browser.caddy` to a private staging directory on the existing Oracle host. Use the full commit and archive digest printed by the packer. Pass the currently deployed commit as `--expect`. The original deployment before browser versioning uses `legacy`. Run on the host from the staging directory.

```sh
sudo python3 document-browser.py activate cueveris-web.tar.gz --revision "$revision" --sha256 "$digest" --expect "$previous"
```

The switch checks the checksum, archive paths, original proxy, Git identity and any shared chunk collisions. Caddy validates the configuration before installation. Release directories live under `/config/cueveris-web` on its persistent config volume. Only the selected release's public directory and content-hashed assets are served. The first switch gracefully reloads the existing HTTPS configuration. Subsequent switches replace a symlink atomically. Failed HTTPS checks restore the previous version.

```sh
sudo python3 document-browser.py rollback --revision "$previous" --expect "$revision"
```

The active version is available anonymously at `/cueveris-release.json`. Use the production upload-and-export test with the two distributed photos, then confirm the existing API health and sample media playback.
