# Chrome Web Store answers

What to paste into each field of the Chrome Web Store developer dashboard (Privacy tab and Store listing) for the LabShelf extension. Written from `packages/browser/manifest.chrome.json`, the privacy policy (`website/privacy.html`, published at https://labshelf.org/privacy) and the site-access code (`documents/code.md`, "The browser's site access"). All fields are in English. When the manifest changes, change the matching line here.

## Single purpose

LabShelf saves research papers from the web into a local library and lets the user read, annotate and cite them.

## Permission justifications

- storage: Keeps the extension's own small state on the user's device: settings, which library folder the user picked, per-device preferences, the user's Cloudflare and AI provider keys, and the service worker's short-lived state. The library itself (papers, PDFs, notes) is stored in the user's folder or the browser's IndexedDB, not here. Nothing stored here is sent anywhere.
- activeTab: When the user clicks the toolbar icon to save a paper, reads the title, DOI and links of that one page; nothing is read from pages the user does not save.
- scripting: Runs the small reader of the saved page's title, DOI and PDF link in the active tab (granted by activeTab), and in a tab the user opened for a publisher PDF.
- downloads: Saves PDFs and files the user exports, and notices a PDF the user downloaded so it can be offered for the library.
- offscreen: Opens an offscreen document that reads the first page of a PDF on the device to identify the paper; no network use.
- nativeMessaging: Talks to LabShelf Helper, an optional program the user installs on their own computer, to compile LaTeX. The extension works without it.

## Host permissions

Granted at install, https only, each for one service and one feature:

- https://api.crossref.org/*: CrossRef, paper metadata by DOI or title.
- https://api.datacite.org/*: DataCite, metadata for datasets and preprints by DOI.
- https://dblp.org/*: dblp, computer-science paper metadata.
- https://openlibrary.org/*: Open Library, book metadata by ISBN.
- https://www.googleapis.com/*: Google Books, book metadata by ISBN.
- https://www.ebi.ac.uk/*: Europe PMC, life-science metadata and open-access full-text links.
- https://eutils.ncbi.nlm.nih.gov/*: PubMed (NCBI E-utilities), metadata by PMID or title.
- https://www.ncbi.nlm.nih.gov/*: PubMed Central, article pages and metadata.
- https://api.openalex.org/*: OpenAlex, metadata, citations and open-access PDF locations.
- https://api.semanticscholar.org/*: Semantic Scholar, metadata, citations and open-access PDF locations.
- https://api.unpaywall.org/*: Unpaywall, open-access PDF locations by DOI.
- https://export.arxiv.org/*: arXiv API, preprint metadata.
- https://arxiv.org/*: arXiv, preprint PDFs.
- https://pmc-oa-opendata.s3.amazonaws.com/*: PubMed Central open-access bucket, open-access PDFs.
- https://api.cloudflare.com/*: Cloudflare API, to install and manage the user's own sharing relay in the user's own Cloudflare account.
- https://dash.cloudflare.com/*: Cloudflare dashboard sign-in for that relay, with the sign-in code exchanged through labshelf.org.
- https://labshelf.org/*: LabShelf website, the invitation directory and the sign-in proxy.

Text for the dashboard's single "host permission justification" box (840 of its 1,000 characters; it covers the fixed hosts, the content script matches and the optional access):

> LabShelf saves research papers into a local library. The fixed hosts are the public scholarly services it queries for the metadata and open-access PDF of the paper the user saves (CrossRef, DataCite, dblp, Open Library, Google Books, Europe PMC, PubMed and PubMed Central, OpenAlex, Semantic Scholar, Unpaywall, arXiv), the Cloudflare API and dashboard for the user's own sharing relay, and labshelf.org for the invitation directory. The content script runs only on Google Scholar and Google Search result pages to add a Save button; it reads nothing else and sends nothing. Access to all other sites is optional: the browser asks the user on first use, from a click, to download a paper's PDF from the publisher's site through the user's own session. Without it LabShelf still saves the current tab and finds arXiv and PubMed Central PDFs.

## Optional host permissions

`https://*/*` and `http://*/*` are in `optional_host_permissions`, not requested at install. The browser asks the user for them on first use, from a click: Allow on the PDF line of the popup, Allow in the library's Find PDF and Ask the author dialogs, or Allow in Settings, Finding papers, Publisher sites. Justification:

> Used to download a paper's PDF from the publisher's site through the user's own browser session (their institutional or personal access), because the PDF can be on any publisher or repository site. It is not needed for the Save button on Google Scholar and Google Search results, which the content script adds without it. Without this access LabShelf still saves the current tab (through activeTab and the fixed hosts above), finds PDFs on the fixed hosts (arXiv and PubMed Central open-access PDFs are still found) and says that publisher sites need access. Automatic PDF offers, the sign-in watch for publisher access and the open-tabs list stay off until the user allows it. The user can revoke it in the browser's extension settings.

AI providers are not part of this grant: when the user saves or tests an AI provider in Settings, the extension asks the browser for that provider's origin only.

## Content script

One content script, `content/searchResults.js`, runs on Google Scholar and Google Search result pages on every Google country domain (`https://scholar.google.<domain>/scholar*` and `https://www.google.<domain>/search*`, google.com and every domain Google lists) and reads nothing else. It adds a Save button to search results; results are read on the page and are not sent anywhere, and the script makes no network request. The buttons appear right after install, without the optional access above; when a hit's PDF needs access to publisher sites, a dialog offers Save without PDF and Open Settings.

## Remote code

Does your extension use remote code? No.

All JavaScript and WebAssembly (including the spell-check and LaTeX engines) is bundled in the package; the content security policy is `script-src 'self' 'wasm-unsafe-eval'` for the bundled Wasm. The extension fetches data only, never code: spelling dictionaries and word lists and Typst packages and templates (from jsDelivr and packages.typst.org), metadata JSON from the services above, and icons.

## Privacy tab: data usage

Privacy policy URL: https://labshelf.org/privacy

Check these data types as collected (the privacy policy, "What the apps send, and to whom", says the same):

- Personally identifiable information: the optional contact email in Settings, sent to Unpaywall and CrossRef; with Receive invitations by email on, a keyed hash of the Cloudflare account email goes to the labshelf.org directory.
- Authentication information: the user's Cloudflare token is kept on the device, sent to Cloudflare to manage the user's own relay, and sent once to labshelf.org during the directory check, which discards it.
- Website content: the title, DOI, ISBN or arXiv ID of a paper the user saves is sent to the services above to look it up; page content is read only for pages the user saves.

Leave unchecked: Health information, Financial and payment information, Personal communications, Location, Web history, User activity. The user's library, notes and annotations stay on the device and are never sent to the maintainer; shared content goes only to the user's own Cloudflare account, end-to-end encrypted. LabShelf has no analytics or telemetry.

Certifications, check all three: the data is not sold to third parties; it is not used or transferred for purposes unrelated to the single purpose; it is not used or transferred to determine creditworthiness or for lending.

## Notes to the reviewer

> No account, sign-in or institutional access is needed to test LabShelf. Everything below works with the fixed hosts only.
>
> 1. Open https://arxiv.org/abs/1706.03762 in a tab, click the LabShelf toolbar icon and click Save. The metadata and the PDF come from the fixed hosts (arXiv and the metadata services), and the paper is added to the library. Open the library from the popup to see it, then read and annotate the PDF.
> 2. To test the optional access: open an article page on a publisher site that is not open access. The popup's PDF line says that LabShelf needs access to publisher sites and shows Allow. Click Allow; Chrome shows its permission prompt for all sites. After granting, the PDF find runs again. Declining leaves everything else working.
> 3. Settings, Finding papers, Publisher sites shows the same state with an Allow button.
> 4. Open https://scholar.google.com/scholar?q=attention+is+all+you+need: result buttons appear without the grant; saving a hit without access to publisher sites offers Save without PDF or Open Settings. On a Google country domain (for example https://scholar.google.com.br/scholar?q=attention or https://www.google.de/search?q=attention) they appear the same way, without the grant.
>
> The native LaTeX helper (nativeMessaging) is optional: the extension saves, reads, annotates and cites papers without it, and the permission is used only when the user has installed the helper and compiles LaTeX. Remote code: none; all code is bundled and only data (dictionaries, templates, metadata) is fetched.
