# Zeus Vault 1.2.0 - Release Notes

**Release type:** Feature and security update
**License:** MIT
**Platforms:** Windows (primary), Linux-ready

## What's new in 1.2.0

### Scan ID

- **Reads passports, driver licences and ID cards on your device**: the face, name, date of birth, sex, nationality, document number, dates and address. The machine-readable zone is checked against its own check digits. The front and back can be scanned together, also when photographed sideways.
- **Finds who it belongs to** by document number, name, date of birth and face, and shows the reasons. You review every field first.
- **No duplicates**: if the person is already on file, that dossier is updated instead of creating a second one, also when the scan comes from an agent. Newer details such as an address or document number replace the old ones, which stay in the field history. The name and date of birth only change if you tick them. People who only share a name stay separate, and scanning the same picture again does not attach it twice.
- **Everything is searchable**: document numbers (with or without spaces), addresses, dates, company and custom fields now work in Global Search. Encrypted fields are never indexed.

### Full database encryption

- **The whole vault file is now encrypted** with AES-256: names, addresses, ID numbers, photos, scans, document text and the search index. Before, only passwords and similar secrets were encrypted inside it.
- **Existing vaults are converted automatically** the first time you open them. The encrypted copy is checked before it replaces the old file. This needs free disk space about the size of your vault.
- **"Plain Copy" backups are gone.** New backups are always encrypted. Old plain copies can still be restored. They stay readable by anyone who has the file, so delete them when you no longer need them.
- Not covered: exported CSV, Excel, JSON and PDF files are readable by design, and programs running under your own Windows account may still reach an open vault.

### Agent access (MCP)

- **Limits per API key**: read only or read and write, password access (off by default) and an expiry date. Existing keys keep the access they had.
- **New setting** to stop API keys while the vault is locked. By default they keep working.
- **Websites cannot reach the server**, very large requests are refused, and refused logins and password reads are recorded in the audit log.
- **New tools**: scan and save ID cards, search and read documents, search by meaning. 29 tools in total.
- **`--mcp-serve` works now.** Before, it stopped right after starting.
- **Only administrators** can see the local token, and restoring a backup revokes all API keys.

### Getting around

- Images and documents open in a **viewer** with next/previous, the text found in the document, and one-click **Find similar**, **Find these faces** and **Read as ID**.
- Search results open the exact image or document. Text searches also list documents that mention your words, and semantic results show names.
- The top search bar works while the search page is already open, and names in any script (such as José or রহিম) are searchable.

### Look and window size

- **New typefaces**: Atkinson Hyperlegible Next and Mono, made so that 0 and O or 1, l and I cannot be mixed up, with Sofia Sans Condensed for figures.
- **See it working**: the vault opens after you sign in or unlock, panels light up under the pointer, searches, ID scans and face matching show what they are doing, a beam passes over the picture being read, totals count up and pages glide in. Turn it off in Settings > Appearance & Motion.
- **Font Scale fills the window**: below 100% it left a blank area on the right and at the bottom, above 100% it cut the page off.
- **Fits smaller screens**: the window opens no larger than your screen and can shrink to 1024 x 640. Profile IDs, phone numbers and page titles no longer break over two lines.

### Dossier PDF

- **Two versions to choose from.** **For printing** has the essentials on at most 5 pages and lists what was left out, with the section in Zeus where you find it. **Digital copy** has everything: all pictures, the text read from scans, all notes and custom fields, and the change history.
- **New layout** with photo, ID document details, address, work, social links, tags, file list and page numbers. Before, most of these were missing.
- **The name is readable again** (it was printed almost white on white), long values wrap instead of being cut off, and names in any script such as রহিম work; they made the export fail before.
- Passwords and secret fields are only printed when you ask for them. The profile list PDF got the same treatment.

### Backup and restore

- **Recovery backup**: one file, protected by a passphrase, that restores the vault on another computer or after Windows is reinstalled. Without the passphrase it cannot be opened, so keep it safe.
- Every backup is **checked before it replaces anything**, a safety copy of the current vault is made first, and a failed restore rolls back.
- **First setup and restore wait for Windows to save the vault key**, so closing the app right after the first launch can no longer make the vault unreadable.

## Also fixed in 1.2.0

### Security

- **Read-only users can no longer export data**, as the documentation already said.
- **Signing in clears an earlier lock**, so the vault no longer comes back locked after a restart.
- **Electron 45.8.3** with current Chromium and Node.js fixes.
- **All known dependency advisories resolved**: `cross-spawn`, `tar`, `unzipper`, `minimatch`, `js-yaml`, `hono`, `semver`. `npm audit` reports 0 vulnerabilities.
- **Generated passwords** no longer use a slightly biased random pick in the core generator.
- **App file protocol** is confined strictly to the interface folder.

### Dashboard and auto-lock

- Live Activity refreshes by itself every 5 seconds; before, it loaded once. The audit chain line now runs the real check instead of always saying "Intact".
- The inactivity lock now follows your mouse and keyboard. Before, it locked a fixed time after signing in, even while you were working. Pages that refresh by themselves do not keep the vault open.

### Search and business contacts

- "People who work **in** technology" found nobody, because "in" was read as the state of Indiana. Words such as in, or and me are words again.
- Adding or editing a B2B contact always failed with a database error. Both work now.

### Image, face and document scanning

- **Far fewer false photo matches.** Similarity was calculated on the wrong scale, so unrelated pictures scored around 70% and always passed the cutoff.
- **Transparent and rotated photos match correctly.** PNG transparency and phone rotation are now handled before fingerprinting.
- **Search in** (Attachments / Gallery / Avatars) now actually filters photo results.
- **Strangers are no longer accepted as a possible match.** The accepted face distance was far wider than the distance between different people. Matching is now based on measured distances, so some weak matches you saw before will show as unknown.
- **Face scanning is many times faster** on computers with a usable GPU, and finds small faces such as an ID portrait.
- **Face data stays with its own photo.** Training a dossier with several photos no longer overwrites one photo's face data with another's. Run **Train faces (all photos)** once to rebuild it.
- **Duplicating a dossier with photos**, and copying face data to another dossier, work again (both always failed before).
- **Group photos** use the largest face as the main subject; saving a photo needs one detection pass instead of two.
- **Better OCR** for transparent, small, low-contrast and rotated scans; the OCR engine is released from memory when idle.
- **Document search** finds words in any order, even when the scan breaks them across lines.
- **Small QR codes** are read from the original photo instead of a shrunken copy.
- **Interrupted scans resume** at the next start.
- **Face engine assets** updated so both halves of MediaPipe come from the same release.

Photo fingerprints are recomputed in the background the first time an existing vault is opened. Text already read from documents is kept.

## What was fixed in 1.1.1

- **Blank window fixed** — packaged app now loads over a local secure protocol.
- **Person Finder verified live** — MediaPipe + deep descriptors find side profiles and partial faces; strict tolerance and margin rules prevent false names.
- **Tokens purge on delete** — deleting a dossier erases its face/photo/document intelligence everywhere.
- **Inherit face data** — re-creating the same person carries references over; Duplicate also clones them.
- **Search quality** — alias translation in NLP + semantic modes, tolerant recall, TF-IDF ranking.
- **PDF contrast** — dossier exports readable dark-on-white.
- **CI gate repaired** — CodeQL action upgraded for the recurring download timeouts.

1.1.0 intelligence (Person Finder, OCR, QR, photo search, 24 MCP tools) all included.
**License:** MIT
**Platforms:** Windows (primary), Linux-ready

## What's new in 1.1.0

- **Person Finder.** MediaPipe multi-face detection (frontal, side, partial) with 478-point meshes, boxes, deep 128-dim descriptors, distance evidence, and strict tolerance + margin rules before naming anyone.
- **Photo search across the archive.** Perceptual tokens for every uploaded image, one-at-a-time queue with visible progress, matched-photo thumbnails and a side-by-side compare view.
- **OCR documents.** Offline Tesseract text extraction on image attachments — searchable by what the document shows, plus QR decoding.
- **Semantic search.** TF-IDF local embeddings (auto-rebuilt), alias-aware natural language search with tolerant recall.
- **Training loop.** Confirm identities and the archive sharpens; "Train faces (all photos)" measures every stored photograph.
- **MCP photo tools.** `photos_image_search`, `photos_match_face`, `photos_bind_face` alongside the existing 21 tools (24 total).
- **Previous release 1.0.0 included:**
- **Fully offline encrypted vault.** Argon2id authentication with lockout and single-session enforcement. AES-256-GCM encryption of sensitive fields with the master key wrapped by the OS secure keychain and bound to the database fingerprint.
- **Dossier intelligence workspace.** Structured profiles, B2B companies contact book, hover previews, per-field copy buttons, per-field change history.
- **Natural language layer.** Deterministic, offline field extraction for people and businesses (name, email, phones, address, company, industry) plus a natural language query interpreter with structured output filters.
- **Tamper-evident audit ledger** with hash chaining enforced by database triggers, plus one-click Security Center verification and integrity checks.
- **MCP server + API keys.** Loopback-only MCP endpoint authenticated by dashboard-generated keys; 22 tools over the same typed API with full role enforcement and immediate revocation.
- **Import/export and backups.** CSV/JSON/XLSX import wizard with column mapping and duplicate detection; CSV/JSON/XLSX/PDF exports with a save dialog; encrypted/plain snapshots with restore.
- **Proper Windows installer.** Frameless custom top bar, per-user install location chooser, Desktop and Start Menu shortcuts, uninstall entry in Apps and Features, and a clean uninstall that also removes user data when requested.

## Highlights

- **Fully offline encrypted vault.** Argon2id authentication with lockout and single-session enforcement. AES-256-GCM encryption of sensitive fields with the master key wrapped by the OS secure keychain and bound to the database fingerprint.
- **Dossier intelligence workspace.** Structured profiles, B2B companies contact book, hover previews, per-field copy buttons, per-field change history.
- **Natural language layer.** Deterministic, offline field extraction for people and businesses (name, email, phones, address, company, industry) plus a natural language query interpreter with structured output filters.
- **Tamper-evident audit ledger** with hash chaining enforced by database triggers, plus one-click Security Center verification and integrity checks.
- **MCP server + API keys.** Loopback-only MCP endpoint authenticated by dashboard-generated keys; 22 tools over the same typed API with full role enforcement and immediate revocation.
- **Import/export and backups.** CSV/JSON/XLSX import wizard with column mapping and duplicate detection; CSV/JSON/XLSX/PDF exports with a save dialog; encrypted/plain snapshots with restore.
- **Proper Windows installer.** Frameless custom top bar, per-user install location chooser, Desktop and Start Menu shortcuts, uninstall entry in Apps and Features, and a clean uninstall that also removes user data when requested.

## First run

1. Double-click `ZeusVault-1.2.0-Setup.exe` and pick your install location.
2. Finish the wizard to install and launch the app.
3. The first-run setup appears before login: it mints the master key, initializes the encrypted database, and asks you to create the **master administrator account**.
4. Sign in with those credentials. The vault seals automatically after inactivity; re-enter your password to unseal.

## Security notes

- The installer is currently unsigned. Windows SmartScreen may warn on first launch ("More info" > "Run anyway").
- Secrets (session tokens, trusted-device keys) are not stored inside the database. They live in an encrypted file outside the vault.
- No telemetry, no ads, no account sync, no cloud dependency.

## Downloads

| File | What for |
| --- | --- |
| `ZeusVault-1.2.0-Setup.exe` | Windows installer (self-contained; includes Electron runtime and all DLLs) |

### Verify the download (SHA-256)

After downloading, verify the installer matches the published checksum:

```powershell
certutil -hashfile .\ZeusVault-1.2.0-Setup.exe SHA256
```

Or read it from the `SHA256SUMS.txt` file in the repository root:

```
ec7a9d790c531940307b954f748aafe7c8465f8dec2ae37fd97e90602f9db256  ZeusVault-1.2.0-Setup.exe
```

Compare to the hash published on the release page. If the hash differs, do not run the file.
