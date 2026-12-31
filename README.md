<div align="center">

<img src="docs/assets/hero.svg" alt="Zeus Vault. Your data. Your vault. Your control." width="100%" />

<img src="docs/assets/credentials.svg" alt="Whole vault encrypted with AES-256. Argon2id passwords. Hash-chained audit. Works offline. Local agent access. MIT licence." width="100%" />

**[Download for Windows](https://github.com/hexengroup-collab/zeus-vault/releases/latest)** &nbsp;·&nbsp; [Watch the video](https://github.com/hexengroup-collab/zeus-vault/releases/latest/download/zeus-vault-demo.mp4) &nbsp;·&nbsp; [Security](#security-architecture) &nbsp;·&nbsp; [Agent access](#mcp-and-api-documentation)

</div>

A private, encrypted dossier workstation for the desktop. Scan an ID and the record writes itself: face, name, address and document number, matched to the person you already have. Every change is attributed, and nothing leaves your computer.

<img src="docs/assets/zeus-vault-demo.webp" alt="Signing in, searching in plain language, scanning an ID card, opening the new dossier and finding the same face again" width="100%" />

<sub>Recorded in the real app with fictional demo data. The portrait is a museum painting in the public domain ([credit](#image-credits)).</sub>

---

## Security Dashboard

| Icon | Component | Implementation | Verified by |
| --- | --- | --- | --- |
| <img src="docs/assets/encryption-lock.svg" alt="Encryption" width="44" /> | Full database encryption | The whole vault file is AES-256 encrypted, including names, photos, scans and the search index. Passwords get a second layer of AES-256-GCM field encryption | Security Center: encryption card |
| <img src="docs/assets/fingerprint-security.svg" alt="Password hashing" width="44" /> | Argon2id password hashing | m=32MB, t=3, p=1, 32 byte output, never stored plaintext | Security Center, user management |
| <img src="docs/assets/identity-key.svg" alt="OS secure keychain" width="44" /> | OS secure keychain | Master key wrapped by the platform credential store | Security Center: key protection row |
| <img src="docs/assets/secure-database.svg" alt="Database binding" width="44" /> | Database binding | Key fingerprint must match the database, or the vault refuses to open | Opening a mismatched database |
| <img src="docs/assets/session-control.svg" alt="Session control" width="44" /> | Single active session | A newer login revokes the previous session instantly | My Account > Sessions |
| <img src="docs/assets/audit-ledger.svg" alt="Hash-chained audit ledger" width="44" /> | Hash-chained audit ledger | Every event links to the previous entry hash; the chain is verified on demand | Security Center > Verify Audit Chain |
| <img src="docs/assets/offline-infrastructure.svg" alt="Local-first storage" width="44" /> | Local-first storage | Offline SQLite database, exportable backups, no cloud account | Settings > Database |
| <img src="docs/assets/integrity-verification.svg" alt="Integrity verification" width="44" /> | Integrity verification | PRAGMA quick_check, foreign key sweep, decrypt spot-check | Security Center > Run Integrity Check |
| <img src="docs/assets/mcp-network.svg" alt="MCP agent access" width="44" /> | MCP agent access | Loopback-only MCP server with dashboard API keys | Settings > MCP Layer, Overview API Keys |
| <img src="docs/assets/security-shield.svg" alt="Inactivity lock" width="44" /> | Inactivity lock | Vault seals after a configurable idle window; the seal survives refreshes | Lock the vault and reload the page |

**Design principles**

- Silence is the default. Anything sensitive is masked until you explicitly reveal it.
- Attribution is mandatory. You always see who created a record and who modified it last.
- The chain is evidence, not decoration. It can be re-verified with one click in Security Center.
- The app validates itself. If the audit chain or database integrity fails, the vault reports it loudly instead of pretending.

---

## Why Zeus Vault (the superior manager)

| | Zeus Vault | Typical profile managers |
| --- | --- | --- |
| Storage | Encrypted everywhere (AES-256 whole-database encryption, AES-256-GCM field encryption, Argon2id, hash-chained audit ledger) | Spreadsheet / CSV / CLIs of plain text |
| Visual search | On-device face descriptors (ageitgey-style distance matching) + perceptual tokens across every photo and attachment | Photo albums, no identity matching |
| Person finding | MediaPipe detection incl. side profiles, small faces such as ID portraits, 128-value face descriptors from 4 crops, measured distance limits + margin rule, plain "no confident match" verdicts | None |
| Text + NLP | Natural-language queries with alias translation and tolerant recall | Keyword filters only |
| Semantic search | TF-IDF local embeddings, semantic profile ranking | None |
| Documents | Offline OCR (Tesseract) on image attachments, searched by visible text and QR payloads | Manual folder digging |
| Photos scope | Attachments, galleries, documents — everything is tokenized once on upload, never re-scanned | None |
| Connectivity | Local MCP server with API keys (29 tools incl. ID card scan, document search and face matching), per-key limits, full RBAC | Zip files |
| Intelligence loop | Training backfill covers avatars, galleries, and attachments; confirmed identities attach as references and sharpen matching | Static records |
| Telemetry | Zero — every byte stays on the machine, verified in Security Center | Ad-supported / cloud-locked |

**The manager that understands faces, documents, and plain language — and proves it with hashes.**

---

## Five Ways to Find Anything

- **Text + NLP** — natural-language queries with alias translation and tolerant recall.
- **Semantic** — TF-IDF local embeddings rank by meaning, not keywords; auto-rebuilt after every token reset.
- **Documents (OCR)** — offline Tesseract reads image attachments; searchable by visible text, with QR decoding in Photos mode.
- **Scan ID** — reads the face, name, address, document number and dates from a passport, licence or ID card, finds the matching dossier with reasons, and creates or updates it after your review. Everything read is searchable.
- **Photos** — perceptual tokens match objects, scenes, and documents across the whole archive without re-scanning; foreground/background tokens stay one-at-a-time with visible progress.
- **Person Finder** — MediaPipe detection (frontal, side, half-visible) + deep descriptors measured on-device; identity is only named when distance *and* winning margin agree, otherwise it honestly reports "no confident match / new person".

---

## Feature Highlights

| Icon | Feature | What it does |
| --- | --- | --- |
| <img src="docs/assets/id-scan.svg" alt="Scan ID" width="44" /> | Scan ID | Reads the face and every field from a passport, licence or ID card, then updates the matching dossier or creates a new one after your review |
| <img src="docs/assets/person-finder.svg" alt="Person Finder" width="44" /> | Person Finder | Finds every face in a photo and names the people you already have, or says plainly that there is no confident match |
| <img src="docs/assets/security-shield.svg" alt="Shield" width="44" /> | Encrypted Profile Management | Unlimited structured dossiers with single-field name, auto-generated `ZV-YYYY-NNNNNN` IDs, custom fields, tags, categories, and per-field history |
| <img src="docs/assets/language-search.svg" alt="Network" width="44" /> | Natural Language Search | Type sentences like "people from Bangladesh who work in technology" and get a structured interpretation with filters, or plain keywords with fuzzy matching |
| <img src="docs/assets/fingerprint-security.svg" alt="Fingerprint" width="44" /> | Deterministic NLP Extraction | Paste free text and get typed fields with semantic category and confidence, verified before saving |
| <img src="docs/assets/business-contacts.svg" alt="Key" width="44" /> | B2B Contact Intelligence | Separate business contact book with industry, website, type of work needed, primary contact, and status (Lead / Active / Dormant) |
| <img src="docs/assets/integrity-verification.svg" alt="Verification" width="44" /> | Security Center | Envelope encryption fingerprints, integrity checks, audit chain verification, sessions, login ledger |
| <img src="docs/assets/audit-ledger.svg" alt="Ledger" width="44" /> | Audit Trail | Append-only hash-chained ledger with per-field change history for every profile |
| <img src="docs/assets/mcp-network.svg" alt="MCP" width="44" /> | MCP Server Integration | Loopback-only MCP server with bearer API keys and 29 tools over the same typed API |
| <img src="docs/assets/identity-key.svg" alt="API keys" width="44" /> | API Key Management | Issue named keys from the dashboard, read-only or read and write, optional password access and expiry, copy once at creation, track last use, revoke any time |
| <img src="docs/assets/import-export.svg" alt="Database" width="44" /> | Import and Export | CSV, JSON, XLSX import wizard with column mapping and duplicate detection; annotated exports plus encrypted backups. Dossier PDF as a printable summary (5 pages at most) or a complete digital copy, in any script |
| <img src="docs/assets/backup-restore.svg" alt="Database" width="44" /> | Backup and Restore | Encrypted point-in-time snapshots, plus a passphrase-protected recovery backup that restores on another computer. Verified before restore, with a safety copy and rollback |
| <img src="docs/assets/roles.svg" alt="Roles" width="44" /> | Role-Based Access | Administrator, Standard, Read-Only roles, enforced server-side |
| <img src="docs/assets/session-control.svg" alt="Session lock" width="44" /> | Lock and Sessions | Persisted manual lock, single active session per user, 90-day trusted device sessions, inactivity vault sealing |

---

## Who Uses Zeus Vault

### 1. Business owners & executives

- Business partner dossiers
- Investor and stakeholder profiles
- Client and supplier records
- Corporate relationship management
- Competitor research profiles

### 2. Lawyers & legal professionals

- Client dossiers
- Case-related contact profiles
- Witness and expert profiles
- Case reference information
- Legal research records

*Subject to confidentiality, access controls, and applicable legal requirements.*

### 3. Lawmakers & policymakers

- Stakeholder profiles
- Policy research dossiers
- Public figure profiles
- Constituency-related contact records
- Meeting and briefing references

### 4. Journalists & researchers

- Source directories
- Interview profiles
- Research subject dossiers
- Investigation reference notes
- Document and evidence references

### 5. Investigators & compliance professionals

- Subject reference profiles
- Investigation-related records
- Due diligence dossiers
- Compliance documentation
- Source and evidence references

### 6. HR & recruitment professionals

- Candidate profiles
- Interview records
- Professional references
- Recruitment history
- Employee documentation

### 7. Financial professionals

- Client reference dossiers
- Business ownership profiles
- Investment research records
- Due diligence documentation
- Relationship records

### 8. Also built for

| Who | Typical records |
| --- | --- |
| Diplomats | Professional contact and briefing dossiers |
| Political consultants | Public stakeholder and campaign research |
| Security consultants | Authorized security assessment records |
| NGOs | Beneficiary and partner records |
| Academics | Research subject and reference profiles |
| Sales directors | Prospect and enterprise account dossiers |
| Family offices | Relationship and asset reference records |
| Corporate intelligence teams | Lawfully collected business intelligence |

*Use Zeus Vault only for records you hold lawfully and are authorized to store.*

---

## Screen Showcase

<table>
<tr>
  <td width="50%">

![Scan ID](docs/screenshots/scan-id.jpg)

  </td>
  <td width="50%">

![Person Finder](docs/screenshots/person-finder.jpg)

  </td>
</tr>
<tr>
  <td width="50%">

![Login](docs/screenshots/login.jpg)

  </td>
  <td width="50%">

![Dashboard](docs/screenshots/overview.jpg)

  </td>
</tr>
<tr>
  <td>

![Profiles](docs/screenshots/profiles.jpg)

  </td>
  <td>

![Dossier](docs/screenshots/dossier.jpg)

  </td>
</tr>
<tr>
  <td>

![Natural language search](docs/screenshots/search.jpg)

  </td>
  <td>

![B2B Contacts](docs/screenshots/b2b.jpg)

  </td>
</tr>
<tr>
  <td>

![Activity logs](docs/screenshots/activity.jpg)

  </td>
  <td>

![User Management](docs/screenshots/users.jpg)

  </td>
</tr>
<tr>
  <td>

![Security Center](docs/screenshots/security.jpg)

  </td>
  <td>

![Import and Export](docs/screenshots/import.jpg)

  </td>
</tr>
<tr>
  <td>

![Backup and Restore](docs/screenshots/backups.jpg)

  </td>
  <td>

![Settings](docs/screenshots/settings.jpg)

  </td>
</tr>
</table>

All captures are real product screens with fictional demo data. Source files live in [docs/screenshots](docs/screenshots).

### Image credits

The face on the specimen ID card and in Person Finder is *Portrait of a Man* by Velázquez, about 1650, from [The Metropolitan Museum of Art](https://www.metmuseum.org/art/collection/search/437875), in the public domain. Icons are from [Lucide](https://lucide.dev) (ISC licence). Typefaces are Atkinson Hyperlegible and Sofia Sans (SIL Open Font License).

---

## Security Architecture

```mermaid
flowchart TD
    USER["User"] --> AUTH["User Authentication"]
    AUTH --> ARGON["Argon2id Password Hashing"]
    AUTH --> LOCK["Vault Lock"]
    LOCK --> KEY["OS Secure Keychain"]
    KEY --> MASTER["Wrapped Master Key"]
    MASTER --> AES["AES-256-GCM Field Encryption"]
    MASTER --> PAGES["AES-256 Database Encryption"]
    AES --> DB[("Encrypted SQLite Database")]
    PAGES --> DB
    DB --> AUDIT["Hash-Chained Audit Ledger"]
    AUDIT --> VERIFY["Integrity Verification"]
    VERIFY --> CMD["Command Deck"]
    CMD --> NLP["NLP Extraction and Search"]
    CMD --> MCP["MCP Server (loopback)"]
```

Each box maps to a real subsystem in `src/main`:

- `services/auth.ts`: Argon2id, login throttling, single active session, 90-day trusted device, vault lock and inactivity sealing.
- `services/keyring.ts`: AES-256-GCM wrapping of the master key with an OS keychain reference.
- `db/encryption.ts`: opens the encrypted database and converts vaults from versions before 1.2.0.
- `lib/crypto.ts`: AES-256-GCM field encryption, hashing, strength estimation, masked secrets.
- `services/audit.ts`: SHA-256 hash chain with an append-only guard trigger.
- `services/security.ts`: PRAGMA quick_check, foreign key sweep, encrypted field spot decryption.
- `mcp/server.ts`: MCP tools over the same typed services, bearer API key gated, loopback only.

---

## Installation and Developer Documentation

### Use the standalone installer

A packaged Windows (or Linux) build ships with the release artifacts: `release/ZeusVault-1.2.0-Setup.exe`.

1. Run the installer.
2. The wizard lets you change the installation directory (default: `%LOCALAPPDATA%\Programs\Zeus Vault`), choose Desktop and Start Menu shortcuts, then press Install.
3. It finishes and launches the app. Uninstalling from Windows removes the app and its local data (the vault, keys, exports, and backups for that user) by design: every fresh install starts from a clean encrypted vault. To keep your data, first save a **recovery backup** (Backup & Restore) somewhere outside the app folder.

### First launch and master account

On first launch the app opens the first-run setup instead of the login:

1. Review the security guarantees the vault will initialize with.
2. Create the **master administrator account** (full name, username, email, password). The password must be at least 12 characters and contain uppercase, a digit, and a symbol.
3. Optionally seed the clearly labeled fictional demonstration profiles.
4. Process ends at the **login screen**. Sign in with the credentials you just created.

Storage locations the app manages:

| Location | Purpose |
| --- | --- |
| `%APPDATA%/Zeus Vault/vault-data/vault.db` | Encrypted local database (profiles, B2B contacts, audit ledger) |
| `%APPDATA%/Zeus Vault/vault-data/vault.key` | Master key wrapped by the OS credential store |
| `%APPDATA%/Zeus Vault/zv-secrets.json` | Session and trusted-device secrets, encrypted with the vault field key |
| `%APPDATA%/Zeus Vault/vault-data/exports` | Exports written by the Export Center |
| `%APPDATA%/Zeus Vault/vault-data/backups` | Vault snapshots created in Backup and Restore |

### Development

Prerequisites: Node 20 or newer, npm, Git.

**Try it locally**

```powershell
git clone https://github.com/hexengroup-collab/zeus-vault.git
cd zeus-vault
npm install
npm run dev
```

**Build and package**

```powershell
npm run build      # renderer + main production build
npm run dist       # NSIS installer into release/
npm test           # 71 tests (crypto, profiles, auth, NLP, scanning, ID reading, backup and restore)
```

**Verify the application shell**

```powershell
npx tsc -b --noEmit
npx tsc -p tsconfig.node.json --noEmit
```

### Project structure

```
src/
  main/
    main.ts            Electron main process, frameless window, lock timer
    ipc.ts             typed IPC surface for every channel
    services/
      auth.ts          login, lock/unlock, sessions, trusted devices
      profiles.ts      profile CRUD, search, FTS index, field history
      b2b.ts           B2B companies contact book
      dashboard.ts     real aggregates for the command overview
      users.ts         admin user management
      categories.ts    custom profile categories
      search.ts        NL query translation and saved searches
      transfer.ts      CSV/JSON/XLSX import, exports, exports
      dossierpdf.ts    printed dossier and profile list layout
      backup.ts        encrypted snapshots, restore, retention
      restore.ts       backup verification, recovery backup restore, rollback
      photos.ts        photo fingerprints, image search, face matching
      docs.ts          offline OCR queue and document search
      idscan.ts        ID matching, dossier create/update from a scan
      security.ts      integrity checks and security center data
      seed.ts          fictional demo seeding (optional first-run)
      keyring.ts       AES-256-GCM master key wrapping
      vault.ts         SQLite open, migrations, encrypted snapshot creation
      audit.ts         hash-chained append-only audit ledger
      secrets.ts       encrypted secrets store outside the database
      settings.ts      typed app settings
    nlp/
      engine.ts        deterministic field extraction with semantic categories
      query.ts         natural language query interpreter
      idcard.ts        ID fields from OCR text and machine-readable zones
    db/
      sqlite.ts        database wrapper with transactions and FTS probe
      encryption.ts    whole-database encryption, conversion of older vaults
      schema.ts        versioned migrations
  preload/
    preload.ts         contextBridge surface (window.zeus)
  renderer/
    src/
      App.tsx          router, boot state machine (splash/setup/lock/app)
      pages/           all screens (Overview ... About)
      components/      Sidebar, TopBar, TitleBar, ProfileTable, Modal, FieldRow
      stores/          session and toast stores (Zustand)
      lib/             clipboard, images, format helpers, useAsync
  shared/
    api.ts             ZeusApi contract
    types.ts           domain types (profiles, B2B, audit, settings, NLP)
    countries.ts       250+ ISO countries with dial codes and regions
    locations.ts       US states, CA provinces, region matcher
    time.ts            military/UTC/relative timestamps
    constants.ts       default settings, roles, labels, event labels
docs/
  screenshots/         README screen captures
tests/                 vitest: crypto, profiles, auth, NLP, scanning, ID reading, backup
resources/             generated icon PNGs, icon.ico, NSIS include script
```

---

## MCP and API Documentation

Zeus Vault exposes a Model Context Protocol server over loopback HTTP. Any agent that speaks MCP can connect once it is turned on in Settings and you have signed in.

**Endpoint**

```
http://127.0.0.1:7421/mcp
```

Transport: Streamable HTTP (stateless). The server listens only on loopback and never on the network. Requests from websites are refused (any `Origin` header, or a `Host` that is not this computer).

**API keys**

- Issue keys from the **Overview dashboard > 04 - Access / API Keys** card: pick a label, click Generate, copy the key **once** (it is shown one time only), paste it into your MCP client config.
- Keys are stored **hashed** (SHA-256) with a display hint of their last four characters, never in plaintext.
- Each key belongs to the user who issued it; tools run with that user's role. Revoke any time from the same card.
- Choose per key: **read only** or **read and write**, whether it **may read stored passwords** (off by default), and an optional **expiry**. Keys made before 1.2.0 keep the access they had.
- API keys **keep working while the vault is locked**. To stop them when it locks, turn off **Settings > Security & Session > MCP Layer > API keys work while the vault is locked**.
- Restoring a backup revokes all API keys, so a key you revoked earlier cannot come back.
- The Settings MCP card shows state, port, endpoint, and client config template. Enabled state can be toggled there; key management stays on the dashboard.

**Client configuration**

```json
{
  "mcpServers": {
    "zeus-vault": {
      "type": "http",
      "url": "http://127.0.0.1:7421/mcp",
      "headers": { "Authorization": "Bearer <API KEY, generated on the Overview dashboard>" }
    }
  }
}
```

**STDIO mode** (for agents that spawn the binary):

```powershell
Zeus Vault.exe --mcp-serve
```

The stdio process offers the same tools and acts as the user signed in to the app. It needs the MCP layer turned on, and it stops when that user locks the vault or signs out.

**Available tools**

| Tool | Scope |
| --- | --- |
| `dashboard_overview` | Live vault statistics |
| `profiles_list`, `profiles_get`, `profiles_search` | Reads, with FTS and natural language query interpretation |
| `profiles_create`, `profiles_update` | Write access (standard role and up) |
| `profiles_lifecycle`, `profiles_duplicate`, `profiles_favorite` | Archive / restore / soft-delete, duplicate, favorite |
| `profiles_field_history`, `profiles_audit`, `audit_list` | Change history and audit trail |
| `profiles_semantic_search`, `documents_search`, `documents_text` | Search by meaning, and search or read the text found in documents |
| `id_card_scan`, `id_card_apply` | Read an ID card and find matching people; save the fields (standard role and up) |
| `photos_image_search`, `photos_match_face`, `photos_bind_face` | Visual search, face matching, and saving a face reference (standard role and up) |
| `nlp_extract` | Deterministic offline extraction (semantic categories plus confidence) |
| `categories_list` | Categories with profile counts |
| `b2b_list`, `b2b_create`, `b2b_update`, `b2b_delete` | B2B companies contact book |
| `users_list` | Administrative account listing |
| `security_integrity` | Database integrity report |
| `export_profiles` | CSV / JSON / XLSX / PDF export (standard role and up) |

**Authentication contract**

- A wrong, missing, expired or revoked key returns an MCP error (-32001 Unauthorized).
- The local token and stdio mode stop while the vault is locked, with a structured error asking to unlock the app. API keys do the same if you turned off their use while locked.
- Passwords are returned or exported only when `includeSensitive: true` is requested, the user has the standard role, and the key is allowed to read passwords. Every such read is written to the audit log.

---

## Roles and Permissions

| Capability | Administrator | Standard | Read-Only |
| --- | --- | --- | --- |
| Create, edit, archive, delete profiles | Yes | Yes | No |
| B2B contacts CRUD | Yes | Yes | No |
| Import and export | Yes | Yes | No |
| Manage categories | Admin | Standard | No |
| Manage users and roles | Admin | No | No |
| Global settings | Admin | No | No |
| View all activity logs | Admin | Own activity only | Own activity only |
| View, search, copy | Admin | Standard | Yes |

Enforced in the main process on every IPC call, not only in the interface.

---

## Roadmap

Shipped in 1.2.0:

- **Full database encryption — live.** Existing vaults are converted automatically the first time they are opened.
- **Safer agent access — live.** Per-key limits, blocked website requests, and new ID card and document tools.
- **Scan ID — live.** Face and fields from passports, licences and ID cards, matched to dossiers and searchable. Someone already on file is updated, never duplicated.
- **Media viewer — live.** Images and documents link to similar photos, face search and ID reading.
- **Recovery backup — live.** Passphrase-protected file that restores the vault on another computer.

Shipped in 1.1.x:

- **Face match — live.** MediaPipe + face-api deep descriptors find faces inside profile, gallery, and attachment photos and match them across the whole archive locally — side profiles and partial faces included, quality-aware precision, distance evidence on every verdict.
- **Image search — live.** Perceptual tokens + QR decoding across dossiers with structured field filters (Global Search → Photos).
- **Model upgrades — live.** Wider deterministic NLP vocabulary, user-editable aliases (Settings → Database), and local TF-IDF embeddings for semantic search.
- **Export destinations — live.** Folder presets (Vault, Documents, Desktop, Downloads, ask-each-time) for exports and backups.

Still planned: PDF text extraction for native PDFs, and an encrypted profile-sharing protocol.

---

## About and Attribution

**Company:** Hexen

**Website:** [hexengroup.com](https://hexengroup.com)

Hexen is a technology organization that builds focused tools for demanding users. Its work emphasizes local-first design, strong cryptography, and interfaces that treat every byte of user data as guarded. Zeus Vault is its encrypted profile intelligence system, built to that same standard on the desktop.

---

## License

This project is released under the MIT License. See the LICENSE file for the full text.
