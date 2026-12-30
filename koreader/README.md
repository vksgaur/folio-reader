# Steep for KOReader

`steep.koplugin` brings unread Steep articles to a Kobo as EPUBs, and sends the passages highlighted in KOReader back to Steep.

## Install
1. Copy `steep.txt.example` into `steep.koplugin`, name it `steep.txt` and fill in its three lines. Use a fine-grained GitHub token limited to Steep's sync repository, with **Contents: Read and write**.
2. Copy the `steep.koplugin` folder to `.adds/koreader/plugins/` on the Kobo and restart KOReader.
3. Tools menu > Steep > Sync now.

The plugin copies `steep.txt` into KOReader's settings and deletes it. The token is stored there unencrypted: revoke it on GitHub if the Kobo is lost. Never commit a filled-in `steep.txt`.

## Syncing by itself
- When Wi-Fi comes on, or you return to the file list, it syncs if the last full sync was over 30 minutes ago. It never turns Wi-Fi on.
- Closing a book with new highlights sends them straight away if Wi-Fi is on, otherwise at the next connection. With a book open it only sends, and shows nothing.
- An article marked **Finished** is archived by Steep the next time Steep opens, and leaves the Kobo once that has been sent.

## Books
EPUBs uploaded to Steep are copied to `Steep Books` in the Kobo's main storage. This needs a private sync repository, because Steep uploads book files only to one. The plugin never removes a book, and a book deleted on the Kobo is not copied again unless you ask for it in the menu.

## How the two stay in step
- The plugin writes only in the `koreader/` folder of the sync repository: one file per article or book, and `index.json`, written last.
- Steep only reads that folder (`takeFromKoreader` in `index.html`, `takeKoreader` in `books-core.js`) and adds what is new.
- Highlights removed on the Kobo stay in Steep. Highlights removed in Steep do not come back.
- `steep_text.lua` follows `renderArticleMarkdown` in `index.html`. Change them together.
- `cacert.pem` is Mozilla's list of certificate authorities (from certifi). KOReader does not check certificates by default; the plugin does.
