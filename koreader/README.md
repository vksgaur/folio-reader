# Steep for KOReader

`steep.koplugin` brings unread Steep articles to an e-reader as EPUBs, and sends the passages highlighted in KOReader back to Steep.

## Install
1. Copy `steep.txt.example` into `steep.koplugin`, name it `steep.txt` and fill in its three lines. Use a fine-grained GitHub token limited to Steep's sync repository, with **Contents: Read and write**.
2. Copy the `steep.koplugin` folder to `koreader/plugins/` on a Kindle (`.adds/koreader/plugins/` on a Kobo) and restart KOReader.
3. Tools menu > Steep > Sync now.

The plugin copies `steep.txt` into KOReader's settings and deletes it. The token is stored there unencrypted: revoke it on GitHub if the e-reader is lost. Never commit a filled-in `steep.txt`.

## Syncing by itself
- When Wi-Fi comes on, or you return to the file list, it syncs if the last full sync was over 30 minutes ago. It never turns Wi-Fi on.
- Closing a book with new highlights sends them straight away if Wi-Fi is on, otherwise at the next connection. With a book open it only sends, and shows nothing.
- An article marked **Finished** is archived by Steep the next time Steep opens, and leaves the e-reader once that has been sent.

## Books
EPUBs uploaded to Steep are copied to `Steep Books` in the device's main storage (`/mnt/us` on a Kindle). This needs a private sync repository, because Steep uploads book files only to one. The plugin never removes a book, and a book deleted on the e-reader is not copied again unless you ask for it in the menu.

EPUBs you put in `Steep Books` yourself are uploaded to `koreader/books/`, and listed under `books` in `koreader/index.json`. Steep puts them on its shelf (`takeKoreaderFiles` in `index.html`) and notes in `books/index.json`, under `kobo`, which of its books each became. The plugin reads that note and treats its own copy as that book, so no second copy is fetched.

## How the two stay in step
- The plugin writes only in the `koreader/` folder of the sync repository: one file per article or book, and `index.json`, written last.
- Steep only reads that folder (`takeFromKoreader` in `index.html`, `takeKoreader` in `books-core.js`) and adds what is new.
- Steep's own highlights are fetched at each full sync and placed when the book or article is opened (`steep_place.lua` finds them in the text). They carry `steep` = the highlight's id in KOReader's record, and go back only if changed on the e-reader, together with what they were (`was`), so Steep can tell which side changed.
- On a black and white screen they are placed in KOReader's light grey, because its colours come out too dark to read through. `steep_color` remembers the colour. It stays as it was in Steep.
- Freehand Pencil marks are kept on the iPad only, so they cannot come across.
- Highlights removed on the e-reader stay in Steep. Highlights removed in Steep do not come back.
- `steep_text.lua` follows `renderArticleMarkdown` in `index.html`. Change them together.
- `cacert.pem` is Mozilla's list of certificate authorities (from certifi). KOReader does not check certificates by default; the plugin does.
