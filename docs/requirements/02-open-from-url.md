# 02 · Open from URL

Area prefix: `REQ-URL`. The pure rules live in `src/shared/importUrl.ts`, the download in `src/main/openUrl.ts`, the DNS check in `src/main/hostGuard.ts`.

## Requirements

### Requirement: Entry points
The app SHALL offer **Open from URL…** in the sidebar's Add data menu, on the Welcome screen and in the command palette, taking one `https://` address.

**ID:** REQ-URL-001 · **Source:** `src/renderer/src/components/OpenUrlDialog.tsx` · **Test:** `scripts/capture-open-url.cjs`

#### Scenario: User opens the dialog
- **WHEN** the user opens Open from URL…
- **THEN** the dialog traps focus and closes with Esc

#### Scenario: User opens a downloaded file
- **WHEN** the user enters an `https://` address and the download succeeds
- **THEN** the file opens as a dataset that works in every tab

### Requirement: Address rules
The app SHALL accept only `https://` addresses of at most 2048 characters with no `user:password@` part.

**ID:** REQ-URL-002 · **Source:** `src/shared/importUrl.ts` (`validateImportUrl`) · **Test:** `scripts/test-open-url.mts`

#### Scenario: Address breaks a rule
- **WHEN** the user enters an `http://` address, another scheme, an address over 2048 characters, or one carrying credentials
- **THEN** it is refused with a message
- **AND** no network request is made

### Requirement: Non-public hosts are refused by spelling
The app SHALL refuse, even over https, `localhost` and `*.localhost`, single-word and local names (`*.local`, `*.internal`, `*.localdomain`, `*.home.arpa`), and any address in a loopback, private, link-local (including 169.254.169.254), carrier-grade NAT, unspecified, multicast or reserved range.

**ID:** REQ-URL-003 · **Source:** `src/shared/importUrl.ts` · **Test:** `scripts/test-open-url.mts`

#### Scenario: Address is written in an unusual spelling
- **WHEN** the user enters a non-public address as `127.1`, `0x7f.1`, `2130706433`, `[::ffff:127.0.0.1]`, with a trailing dot or in upper case
- **THEN** it is refused

### Requirement: Non-public hosts are refused by resolution
The app SHALL resolve the host name itself, refuse it when any resolved address is non-public, and connect to exactly the addresses it checked.

**ID:** REQ-URL-004 · **Source:** `src/main/hostGuard.ts`, `src/main/openUrl.ts` · **Test:** `scripts/test-open-url-download.mts` (stub DNS)

#### Scenario: Host name resolves to a non-public address
- **WHEN** any address the host name resolves to is non-public
- **THEN** the download is refused

#### Scenario: Connecting after the check
- **WHEN** the app connects to a host it has checked
- **THEN** no second lookup happens, so DNS rebinding cannot change the answer
- **AND** the certificate is still verified against the name
- **AND** the same checks run again for every redirect

### Requirement: Restricted ports
The app SHALL refuse the ports browsers refuse (mail, chat, file sharing, X11 and so on, for example 25, 110, 143, 465, 587, 993, 995, 6000–6063, 6665–6669, 6697).

**ID:** REQ-URL-005 · **Source:** `src/shared/importUrl.ts` (`isRestrictedPort`) · **Test:** `scripts/test-open-url.mts`

#### Scenario: Address uses a restricted port
- **WHEN** the user enters an address with a restricted port
- **THEN** the app gives a message

#### Scenario: Address uses an ordinary port
- **WHEN** the user enters an address with port 443, 8443 or 8080
- **THEN** the port is accepted

### Requirement: Format detection
The app SHALL take the file type from the end of the path (`.csv`, `.tsv`, `.txt`, `.parquet`, `.json`, `.jsonl`, `.ndjson`; query string and fragment ignored), else from the server's `Content-Type`, else from the first bytes; if none tells, it SHALL say so.

**ID:** REQ-URL-006 · **Source:** `src/shared/importUrl.ts` (`resolveFormat`, `sniffContent`) · **Test:** `scripts/test-open-url.mts`, `scripts/test-open-url-download.mts`

#### Scenario: Type cannot be told
- **WHEN** neither the path, the `Content-Type` nor the first bytes tell the file type
- **THEN** the app says so

#### Scenario: Unsupported content
- **WHEN** the address points to an Excel workbook, an archive (zip, gzip and so on) or a web page
- **THEN** it is refused with a reason that names what to do

### Requirement: Download limits
The app SHALL cap a download at 500 MB, end it when no answer or no data arrives for 60 seconds, and follow at most 5 redirects, each checked like a typed address.

**ID:** REQ-URL-007 · **Source:** `src/shared/importUrl.ts` (constants), `src/main/openUrl.ts` · **Test:** `scripts/test-open-url-download.mts`

#### Scenario: Redirect to http
- **WHEN** a download redirects to `http://`
- **THEN** the redirect is refused

#### Scenario: A limit is exceeded
- **WHEN** a download exceeds the size, time or redirect limit
- **THEN** it ends with a specific message
- **AND** no dataset or temporary file is left

### Requirement: What is sent
The app SHALL send a plain `GET` with `User-Agent: Sightline` and nothing else that identifies the user: no cookies, no `Authorization`, nothing about files or the user name.

**ID:** REQ-URL-008 · **Source:** `src/main/openUrl.ts` (`REQUEST_HEADERS`) · **Test:** `scripts/test-open-url-download.mts`, `scripts/capture-open-url.cjs`

#### Scenario: Request seen by a test server
- **WHEN** the app downloads from a loopback test server
- **THEN** the server's request log shows only those headers

#### Scenario: File needs a sign-in
- **WHEN** the file needs a sign-in
- **THEN** the download fails with a message saying so

### Requirement: Naming
The app SHALL name the dataset after the last part of the address's path (decoded) and use the address as its tooltip and its `path`.

**ID:** REQ-URL-009 · **Source:** `src/shared/importUrl.ts` (`urlDisplayName`) · **Test:** `scripts/test-open-url.mts`

#### Scenario: Address with a query string
- **WHEN** the user opens `https://example.org/data/orders.csv?v=2`
- **THEN** the dataset is named `orders.csv`

### Requirement: Progress and Cancel
The app SHALL show bytes received (and a percentage when the server announced the size) and a **Cancel download** button (also Esc), then the normal import progress.

**ID:** REQ-URL-010 · **Source:** `src/main/openUrl.ts`, `src/main/openUrlIpc.ts` · **Test:** `scripts/test-open-url-download.mts`, `scripts/test-open-url-tls.mts`

#### Scenario: Download is cancelled or fails
- **WHEN** the user cancels a download or it fails for any reason
- **THEN** no dataset and no temporary file are left

#### Scenario: Failure message
- **WHEN** the download fails because of not found, refused connection, timeout, redirect to non-https, web page instead of data, too large or a certificate that cannot be verified
- **THEN** the message is specific to that cause

### Requirement: Hostile servers
The app SHALL always settle a download, with no uncaught exception and nothing left behind, when a server answers badly.

**ID:** REQ-URL-011 · **Source:** `src/main/openUrl.ts` · **Test:** `scripts/test-open-url-malformed.mts`, `scripts/test-open-url-memory.mts`

#### Scenario: Server answers badly
- **WHEN** a server answers with status 999, 600 or 101, with 1xx responses, with a cut-off answer or with garbage bytes, or the user cancels during any of these
- **THEN** the download ends cleanly
- **AND** timers are cleared

### Requirement: Test-only loopback access
The app SHALL allow `http://` to loopback hosts only in an unpackaged build started with `SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP=1`.

**ID:** REQ-URL-012 · **Source:** `src/main/openUrlIpc.ts` · **Test:** `scripts/test-open-url-download.mts`

#### Scenario: Loopback access is switched on
- **WHEN** the window tries to turn on loopback access
- **THEN** nothing in the window can do so

#### Scenario: Other private addresses
- **WHEN** an address is private but not loopback, or a name resolves to one
- **THEN** it stays refused, including as a redirect target

### Requirement: Workspaces and refresh
The app SHALL save a URL dataset in a workspace as the address verbatim, download it again whenever the workspace opens, and download it again on Refresh with the same progress and Cancel.

**ID:** REQ-URL-013 · **Source:** `src/shared/workspace.ts`, `src/main/workspaceFile.ts`, `src/main/refresh.ts` · **Test:** `scripts/test-open-url-workspace.mts`, `scripts/test-refresh-integration.mts`

#### Scenario: Address carries a token
- **WHEN** the user opens the dialog
- **THEN** it warns that a token in the query string is saved in the workspace file

#### Scenario: Download fails on opening a workspace
- **WHEN** a URL dataset's download fails as a workspace opens
- **THEN** the dataset sits under **Not loaded** with the reason and **Try again** / **Skip**

#### Scenario: Pins and filters
- **WHEN** a URL dataset has pins or shared filters
- **THEN** they follow the dataset by its address

#### Scenario: Older build
- **WHEN** a build that predates URL sources opens the workspace
- **THEN** it keeps the entry unchanged

### Requirement: Known limitation: scope
Open from URL SHALL remain limited to public single files of at most 500 MB: no Excel, compressed files, glob patterns, sign-in or private networks.

**ID:** REQ-URL-014 · **Status:** Limitation · **Source:** `README.md` (Known limitations)

#### Scenario: Address is outside the scope
- **WHEN** the user opens an address for an Excel file, a compressed file, a glob pattern, a file that needs sign-in, a private network or a file over 500 MB
- **THEN** it is not supported (documented limitation)
