# Native dark-theme detection

Nightshift used to decide whether a page already has its own dark theme from two
static sources only: the bundled compatibility registry (Dark Reader's
`dark-sites.config` plus `Config/manual-dark-sites.config`) and the selector
rules in Dark Reader's `detector-hints.config`. Those lists cannot describe a
site that is not listed, and they cannot follow a theme switch that happens
while the page is open.

`theme-detector.js` adds a decision layer in front of the existing engine. It
does not replace the engine, the registry, or the site rules; it answers one
question — *is this page already dark?* — and the content script keeps the
resulting behaviour identical to the previous release when the answer is no.

## Decision states

| State | Meaning | Engine |
|---|---|---|
| `native-dark` | The page states or clearly renders its own dark theme. | not applied |
| `needs-dark` | Evidence says the page is not natively dark. | applied |
| `mixed-or-unknown` | No usable signal. | applied, as before |
| `user-forced-dark` | The user explicitly enabled this site. | applied |
| `user-disabled` | The user explicitly disabled this site. | not applied |

`mixed-or-unknown` deliberately keeps the engine on. Nightshift's product
contract is to darken ordinary pages, so only positive native-dark evidence may
suppress it; a page with no evidence must behave exactly as it did in 1.0.20.

## Signal priority

Signals are evaluated from strongest to weakest, and the first verdict decides.
A weaker signal never overrules a stronger one, so a dark hero panel cannot
outvote an explicit `light` declaration.

1. **Markup declarations** — `class`/`data-*` theme markers on `html` and
   `body`, and `meta[name="color-scheme"]`. Independent of rendering and timing.
2. **Compatibility registry** — `NO_DARK_THEME`, `SYSTEM_THEME` and
   `TARGET`/`MATCH` rules from the vendored detector hints. These read page
   markup through selectors, so they also work while the engine is applied.
3. **Computed `color-scheme`** — only read while the engine is off.
4. **Viewport sampling** — up to 16 `elementFromPoint` samples, skipping media
   elements, extension-owned nodes and transparent surfaces (the parent chain is
   walked for the effective background). Suppression requires ≥ 85 % of sampled
   surfaces to be dark; one light surface makes it a mixed layout, not a dark
   theme.

`NO_DARK_THEME` and `SYSTEM_THEME` entries were already generated into
`known-dark-sites.js` but were never consulted by the shipped code; they are now
part of the registry tier.

## Why sampling is skipped while the engine is on

Dark Reader recolors the page through injected CSS, so `getComputedStyle`
returns Nightshift's own colors instead of the site's. Sampling in that state
would let the extension detect itself as a native dark theme. Tiers 3 and 4 are
therefore only used while the engine is off; tiers 1 and 2 are markup reads and
stay available.

Tier 3 has a second guard. `nightshift.css` declares `color-scheme: dark` on the
marked root, so while `data-nightshift-active` is present the computed value can
be the extension's own declaration rather than the page's. Dark Reader's sheet
can also outlive the engine's "on" state for a frame. Tier 3 therefore returns no
verdict at all on a marked document; the engine-off gate alone was not enough,
and reading its own marker back confirmed a native-dark page to itself.

Consequence: a site that switches to its own dark theme *while Nightshift is
already applied* is recognised only through a markup or registry signal. Sites
that signal their theme with a class, attribute or `color-scheme` declaration —
the common case — are covered.

## Stability

Sampling is the one signal that can flicker while a page paints. A sampling-only
verdict is treated as provisional:

- it may suppress the engine immediately (suppressing is the safe direction: it
  prevents double-darkening),
- it is persisted to `autoDisabledSites` only after two consecutive identical
  observations,
- re-observation is scheduled a bounded number of times, so a page that never
  stops repainting cannot be polled.

Root and body attributes are observed unfiltered because site theme markers use
arbitrary attribute names; the settle timer (400 ms, reset per burst) keeps that
from costing an assessment per mutation. The two attributes Nightshift writes
itself (`data-nightshift-active`, `data-nightshift-google-docs`) are skipped in
the callback. Otherwise every styling pass would wake the observer, schedule
another assessment 400 ms later, and rewrite the attribute — a self-sustaining
loop that also let the extension confirm its own styling as site evidence.
`head` is observed separately for late-added `color-scheme` declarations, and
`popstate`/`hashchange` re-check single-page-app routes.

## Rollback

`nativeDetection` is a normal stored setting (default on, `false` disables it).
It gates only the new tiers: the registry and site rules keep working exactly as
they did before, so an upgrade can never lose an existing automatic exclusion.

## Boundaries

- Static registry entries still behave as before: they exclude a host from the
  engine rather than being re-verified by sampling. Changing that is a separate
  decision with its own screenshot comparison.
- `images.ts` from Nyx is intentionally not used. Untouched image pixels remain a
  P0 requirement and are covered by `Tests/smoke/image-preservation.spec.js`.
- Contrast repair, OKLab palette mapping and stylesheet transport hardening are
  not part of this layer.

## Real-device verification

Run against Safari 27.3 on macOS 26.7.4, signed with an Apple Development
certificate (a personal team is enough). The extension only reaches Safari when
the containing app carries a Team ID: an ad-hoc signature registers in
`pluginkit` but never appears in Safari's extension list, and neither the
"Allow unsigned extensions" switch nor a self-signed certificate changes that.

Test pages live outside the repository so they can be replayed without touching
the product build. With the system in Dark mode and `globalMode` at its default
(`system`):

| Page | Engine | Settled surface |
| --- | --- | --- |
| Plain light page | on | engine dark background |
| `html.dark` | off | the site's own `#0f1115` |
| `meta color-scheme=dark` | off | the site's own `#14161a` |
| `data-theme="dark"` | off | the site's own `#101318` |
| `<body class="dark">` | off | the site's own `#0d0f12` |
| Light page with a dark header band | on | engine dark background |
| Page that switches to dark 1.2 s after load | on → off | the site's own `#0e1014` |

The last row is the one that failed the first time: Safari attaches content
scripts at `document_start`, when `<body>` does not exist yet, so the body
observer was never installed and the engine kept recoloring a page that had
already switched itself to dark. Observers are now attached whenever a target
appears. The same run confirmed that `autoDisabledSites` persists in Safari's
extension storage (`["127.0.0.1:8765"]` after the dark fixtures).

Two operational notes for anyone repeating this:

- Each build registers its product in LaunchServices. If the app also lives in
  `/Applications`, Safari lists the extension twice and the stale copy can be
  the one that runs, which makes the engine appear to fight itself. Run
  `lsregister -u` on the build product after installing.
- Content scripts stay blocked until website access is granted. Safari shows it
  as a toolbar button whose help text is "Extension wants to access more
  websites"; approving it writes `*://*/*` to `GrantedPermissionOrigins`.
