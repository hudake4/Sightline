# 02 · Open from URL

Area prefix: `REQ-URL`. The pure rules live in `src/shared/importUrl.ts`, the download in `src/main/openUrl.ts`, the DNS check in `src/main/hostGuard.ts`.

## REQ-URL-001 · Entry points
The system shall offer **Open from URL…** in the sidebar's Add data menu, on the Welcome screen and in the command palette, taking one `https://` address.
- **Acceptance:** the dialog traps focus, closes with Esc, and opens the downloaded file as a dataset that works in every tab.
- **Source:** `src/renderer/src/components/OpenUrlDialog.tsx` · **Test:** `scripts/capture-open-url.cjs`

## REQ-URL-002 · Address rules
The system shall accept only `https://` addresses of at most 2048 characters with no `user:password@` part.
- **Acceptance:** `http://`, other schemes, over-long addresses and addresses carrying credentials are refused with a message before any network request.
- **Source:** `src/shared/importUrl.ts` (`validateImportUrl`) · **Test:** `scripts/test-open-url.mts`

## REQ-URL-003 · Non-public hosts are refused by spelling
The system shall refuse, even over https, `localhost` and `*.localhost`, single-word and local names (`*.local`, `*.internal`, `*.localdomain`, `*.home.arpa`), and any address in a loopback, private, link-local (including 169.254.169.254), carrier-grade NAT, unspecified, multicast or reserved range.
- **Acceptance:** every spelling is caught: `127.1`, `0x7f.1`, `2130706433`, `[::ffff:127.0.0.1]`, a trailing dot and upper case.
- **Source:** `src/shared/importUrl.ts` · **Test:** `scripts/test-open-url.mts`

## REQ-URL-004 · Non-public hosts are refused by resolution
The system shall resolve the host name itself, refuse it when any resolved address is non-public, and connect to exactly the addresses it checked.
- **Acceptance:** no second lookup happens (DNS rebinding cannot change the answer); the certificate is still verified against the name; the same checks run again for every redirect.
- **Source:** `src/main/hostGuard.ts`, `src/main/openUrl.ts` · **Test:** `scripts/test-open-url-download.mts` (stub DNS)

## REQ-URL-005 · Restricted ports
The system shall refuse the ports browsers refuse (mail, chat, file sharing, X11 and so on, for example 25, 110, 143, 465, 587, 993, 995, 6000–6063, 6665–6669, 6697).
- **Acceptance:** those ports give a message; 443, 8443 and 8080 are accepted.
- **Source:** `src/shared/importUrl.ts` (`isRestrictedPort`) · **Test:** `scripts/test-open-url.mts`

## REQ-URL-006 · Format detection
The system shall take the file type from the end of the path (`.csv`, `.tsv`, `.txt`, `.parquet`, `.json`, `.jsonl`, `.ndjson`; query string and fragment ignored), else from the server's `Content-Type`, else from the first bytes; if none tells, it shall say so.
- **Acceptance:** Excel workbooks, archives (zip, gzip and so on) and web pages are refused with a reason that names what to do.
- **Source:** `src/shared/importUrl.ts` (`resolveFormat`, `sniffContent`) · **Test:** `scripts/test-open-url.mts`, `scripts/test-open-url-download.mts`

## REQ-URL-007 · Download limits
The system shall cap a download at 500 MB, end it when no answer or no data arrives for 60 seconds, and follow at most 5 redirects, each checked like a typed address.
- **Acceptance:** a redirect to `http://` is refused; exceeding any limit ends the download with a specific message and leaves no dataset or temporary file.
- **Source:** `src/shared/importUrl.ts` (constants), `src/main/openUrl.ts` · **Test:** `scripts/test-open-url-download.mts`

## REQ-URL-008 · What is sent
The system shall send a plain `GET` with `User-Agent: Sightline` and nothing else that identifies the user: no cookies, no `Authorization`, nothing about files or the user name.
- **Acceptance:** a request log of a loopback test server shows only those headers; a file that needs a sign-in fails with a message saying so.
- **Source:** `src/main/openUrl.ts` (`REQUEST_HEADERS`) · **Test:** `scripts/test-open-url-download.mts`, `scripts/capture-open-url.cjs`

## REQ-URL-009 · Naming
The system shall name the dataset after the last part of the address's path (decoded) and use the address as its tooltip and its `path`.
- **Acceptance:** `https://example.org/data/orders.csv?v=2` is named `orders.csv`.
- **Source:** `src/shared/importUrl.ts` (`urlDisplayName`) · **Test:** `scripts/test-open-url.mts`

## REQ-URL-010 · Progress and Cancel
The system shall show bytes received (and a percentage when the server announced the size) and a **Cancel download** button (also Esc), then the normal import progress.
- **Acceptance:** a cancel or any failure leaves no dataset and no temporary file; messages are specific (not found, refused connection, timeout, redirect to non-https, web page instead of data, too large, certificate not verifiable).
- **Source:** `src/main/openUrl.ts`, `src/main/openUrlIpc.ts` · **Test:** `scripts/test-open-url-download.mts`, `scripts/test-open-url-tls.mts`

## REQ-URL-011 · Hostile servers
The system shall always settle a download, with no uncaught exception and nothing left behind, when a server answers badly.
- **Acceptance:** status 999 / 600 / 101, 1xx responses, a cut-off answer, garbage bytes, and Cancel during each all end cleanly; timers are cleared.
- **Source:** `src/main/openUrl.ts` · **Test:** `scripts/test-open-url-malformed.mts`, `scripts/test-open-url-memory.mts`

## REQ-URL-012 · Test-only loopback access
The system shall allow `http://` to loopback hosts only in an unpackaged build started with `SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP=1`.
- **Acceptance:** nothing in the window can turn it on; every other private address, and a name that resolves to one, stays refused, including as a redirect target.
- **Source:** `src/main/openUrlIpc.ts` · **Test:** `scripts/test-open-url-download.mts`

## REQ-URL-013 · Workspaces and refresh
The system shall save a URL dataset in a workspace as the address verbatim, download it again whenever the workspace opens, and download it again on Refresh with the same progress and Cancel.
- **Acceptance:** the dialog warns that a token in the query string is saved in the workspace file; a failed download leaves the dataset under **Not loaded** with the reason and **Try again** / **Skip**; pins and shared filters follow the dataset by its address; a build that predates URL sources keeps the entry unchanged.
- **Source:** `src/shared/workspace.ts`, `src/main/workspaceFile.ts`, `src/main/refresh.ts` · **Test:** `scripts/test-open-url-workspace.mts`, `scripts/test-refresh-integration.mts`

## REQ-URL-014 · Known limitation: scope
Open from URL shall remain limited to public single files of at most 500 MB: no Excel, compressed files, glob patterns, sign-in or private networks.
- **Status:** Limitation · **Source:** `README.md` (Known limitations)
