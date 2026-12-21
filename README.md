# @sasjs/release

Simple and safe release management. Releases from conventional commits, for any host. Zero dependencies, one file.

The version is the git tag. Nothing writes a version into `package.json`, nothing commits, nothing pushes to a branch: the tag names the commit that was merged, and the release notes are the commits it covers. GitHub, Gitea, GitLab and a laptop all run the same command.

```bash
npx @sasjs/release --dry-run          # what it would tag, and the notes
npx @sasjs/release --tag --push-tag   # cut it
npx @sasjs/release --tag --host gitlab --release
```

## Why not a release toolchain

`semantic-release` and `release-please` arrive with a few hundred packages, a plugin per job, and advisories that no one can fix (their copies of `npm`, `glob` and `undici` are bundled inside the tool). This is ~450 lines and installs nothing, so there is nothing to audit and nothing to upgrade. It also does not need a `gh` CLI, `curl`, `jq` or `tea`: the host calls are plain `fetch`.

### What it deliberately does not do

There is no release commit, so **no changelog file is written and `package.json` is not bumped in git**. Both of those mean a runner pushing to the default branch, which means a token with bypass on a protected branch, which is the permission that is hardest to justify and easiest to get wrong.

- **The changelog is the release page.** It is generated from the commits the tag covers, on every run, from git alone.
- If a file is wanted anyway, it does not have to be in git: attach the notes as an asset (`--notes-file NOTES.md --asset NOTES.md`), or generate the file at docs-build time from `git log <prev>..<tag>` - the same data, no write.
- **`package.json` is stamped in the publishing job, not in the repository**: `npm version "${TAG#v}" --no-git-tag-version` before `npm publish`. The tarball carries the right version and nothing is committed.
- The committed `package.json` therefore says `0.0.0` - meaning unset, not stale. A version there would be a claim the repository cannot keep true, since updating it is the commit this design refuses. `prepublishOnly` refuses to publish while the version is still `0.0.0`, so a hand-run publish fails loudly instead of putting `0.0.0` on the registry.
- Consequence: installing **from git** (`npm i github:sasjs/release`) or packing outside CI gives `0.0.0`. Install from the registry, or use the action at a pinned commit, which is what a consumer wants anyway.

Two things it does that the toolchain cannot:

- **A failed release is re-runnable.** If a run dies after the tag is cut - the push rejected, the API down, the runner killed - re-running with the same flags finishes it. The tag is reused instead of refused, the notes are rebuilt from the commits the tag covers, an existing release is found rather than re-created (GitHub answers 422, Gitea and GitLab 409), and an asset that is already attached is reported, not treated as a failure.
- **Nothing lands on your default branch.** No release commit, no `package.json` bump, no second push for the tag, so no protected-branch or app-token dance.

## Options

| Option | Meaning |
| --- | --- |
| `--repo-dir <path>` | repository to work in (default: cwd) |
| `--tag-prefix <p>` | prefix before the version in the tag (default `v`) |
| `--since <ref>` | count commits after this ref (default: newest prefixed tag) |
| `--paths <a,b>` | only commits touching these paths - monorepos |
| `--level <l>` | force `patch`, `minor` or `major` instead of classifying |
| `--prerelease <id>` | cut `<version>-<id>.1`, or continue the last one (`beta.2` -> `beta.3`); the release is marked as a prerelease |
| `--dry-run` | say what it would do; write nothing, send nothing |
| `--notes-file <path>` | write the release notes here |
| `--output <path>` | append `released`, `version`, `tag`, `level` as `key=value` |
| `--tag` | create the annotated tag (reused when it already names HEAD) |
| `--push-tag` | push the tag to `origin` |
| `--host <h>` | `none` (default), `github`, `gitea`, `gitlab` |
| `--release` | create the release on the host |
| `--repo <owner/name>` | repository on the host (default: from the git remote) |
| `--api-url <url>` | host API base, for a self-hosted instance |
| `--token-env <NAME>` | environment variable holding the token |
| `--asset <path>` | file to attach (repeatable; GitHub and Gitea upload it) |
| `--config <path>` | config naming the assets to attach; the `release.assets` of `sasjs/sasjsconfig.json` is read by default, then a `.releaserc` |
| `--audit` | judge the npm audit report: the production tree is never exemptible, a dev advisory passes only when the allowlist argues for it |
| `--audit-level <l>` | severity floor, `info` to `critical` (default `low`) |
| `--audit-require-source` | require an exact numeric npm source on every exemption; requires `--audit` (opt-in) |
| `--audit-require-severity` | require an exact severity on every exemption; requires `--audit` (opt-in) |
| `--audit-require-packages` | require a nonempty list of nonempty exact report keys on every exemption; requires `--audit` (opt-in) |
| `--audit-omit <a,b>` | judge an npm omit set instead of the full tree: comma-separated `dev`, `optional`, `peer` (eg `dev,optional`) |
| `--audit-config <path>` | exemption list (default `scripts/audit-allowlist.json`; a repository without one has none) |
| `--audit-report <path>` | write the report this run judged |
| `--audit-input <path>` | read a recorded full-tree report instead of running npm; any exemption requires `--audit-prod-input` as well |
| `--audit-prod-input <path>` | read a recorded production report, required for a replay with any exemption |
| `--assert-no-dependencies` | fail unless the installed `@sasjs/release` ships no dependencies |
| `--coverage-ratchet` | fail when a coverage metric falls below the summary published for the base branch |
| `--coverage-head <path>` | the summary this run produced (default `coverage/coverage-summary.json`) |
| `--coverage-base <path>` | the summary published for the base commit; on Gitea the locator writes the summary it found here (default `coverage-base/coverage-summary.json`) |
| `--coverage-tolerance <n>` | percentage points that may be lost unremarked (default `0.05`) |
| `--coverage-missing-baseline <f>` | `fail` (default) or `skip` when the base summary is absent |
| `--coverage-missing-note <text>` | the fail branch's explanation of the missing baseline, for a caller whose reason is not "none was published" |
| `--coverage-markdown <path>` | write the comparison as a pull request comment here |
| `--coverage-note <text>` | say where the baseline came from, in that comment |
| `--coverage-locate` | find the baseline published for a base commit - a GitHub Actions run, or on Gitea the `coverage-baselines/<sha>.json` summary, which it writes to `--coverage-base` - and report `run-id`, `source` and `missing`; see "Finding the baseline" |
| `--coverage-base-sha <sha>` | the base commit to locate a baseline for, with `--coverage-locate` |
| `--no-assets` | cut the release with no files attached; the artefacts are built from the tag and attached later |
| `--keep-draft` | leaving the release a draft after attaching, rather than publishing it |
| `--attach <tag>` | upload the configured assets to a release that already exists, and cut nothing |
| `--verify-assets` | with `--attach`, require GitHub SHA-256 digests for every named file before publishing; unsupported hosts and `--dry-run` fail (except the read-only `--show-context` mode) |
| `--asset-link <n=url>` | link to attach (repeatable; the only asset shape GitLab has) |
| `--discover-publish` | resolve and validate a publish tag without reading the package or registry |
| `--prepare-publish` | gate a publish instead of cutting a release - see below |
| `--sha <sha>` | commit to look for a tag at, with `--prepare-publish` (default: `HEAD`) |
| `--branch <ref>` | the branch a publishable tag must be on (default: `HEAD`) |
| `--registry <url>` | registry to ask whether the version exists (default: the public npm registry) |
| `--republish` | publish even when the registry already serves that version |
| `--draft` | create the release as a draft: the release is invisible. On GitHub the tag is created when the draft is published, not now; Gitea and GitLab create it with the release |

Exit codes: `0` released or nothing to release, `1` a failed check (`--audit` or `--assert-no-dependencies`), `2` usage, git or host error.

The result is printed as `key=value` lines, so a pipeline can feed it to whatever variable protocol it has - `$GITHUB_OUTPUT`, `$GITHUB_ENV`, a dotenv artifact, nothing at all - with `--output`.

## The publishing half

Before a publish workflow builds anything it has to answer three questions: which version is this run for, may it be published at all, and is it already on the registry? Those answers are the same in every repository, and the shell that produced them was copied into each one - where a shallow clone, a tag cut from an unmerged branch, and a version that had already been published were each handled slightly differently.

`--prepare-publish` answers them from git and the registry, writes nothing but the version, and creates no tag:

```bash
npx @sasjs/release --prepare-publish --sha "$SHA" --branch main --output "$GITHUB_OUTPUT"
```

| Question | Answer |
| --- | --- |
| which version? | the newest `v*` tag at `--sha`; when there is none, `skip=true` - unless the clone is shallow, which is a failure, because a clone without tags cannot tell "this release cut no tag" from "I cannot see the tags" |
| may it be published? | the tag has to be an ancestor of `--branch` or `origin/<branch>` - a tag cut from a branch nobody merged is refused, while a local branch that is merely behind is reported and does not block |
| what version will npm read? | the tag's, written into `package.json` - so the tarball and the release cannot disagree |
| is it already there? | the registry is asked; an existing version gives `publish=false`, unless `--republish` |

It prints, and emits with `--output`: `skip`, `tag`, `version`, `publish`, `exists`.

For a pipeline that must check out the tag **before** changing the package, `--discover-publish` does just the Git decision. It emits `skip`, `tag`, and `version`, does not read or stamp `package.json`, and never contacts a registry. Supply either `--tag` (an actual prefixed SemVer tag) or `--sha` (a full 40- or 64-character commit object ID); otherwise it uses HEAD. Discovery selects by SemVer precedence and rejects equal-precedence ties rather than choosing arbitrarily. Numeric-prefixed malformed versions fail even beside valid versions. If there is no numeric-prefixed tag, a nonnumeric tag with the configured nonempty prefix (for example `vbad` or `vdocs`) also fails rather than silently skipping: such names cannot be distinguished from malformed release tags. Nonmatching tags are ignored, as are nonnumeric prefixed tags when a numeric-prefixed tag is present; with an empty prefix nonnumeric tags are ignored. This is a deliberate fail-closed change for repositories using prefixed non-version tags alone. A shallow checkout fails even when it has a tag, because the checkout may omit another tag at the same commit.

The branch must resolve, and the tag must be reachable from `--branch` or its `origin` tracking branch. A short branch name resolves `refs/heads/<name>`, `refs/remotes/<name>`, and `refs/remotes/origin/<name>`, never a same-named tag. `origin/<name>` selects that tracking branch; other remote shorthand names are also supported. Fully qualified refs, HEAD, full object IDs and revision suffixes are supported. Explicit refs select only that ref, so `refs/heads/main` does not fall back to `origin/main`. Do not treat discovery as permission to publish: run `--prepare-publish` on the checked-out tag, validate its complete output, then use its `publish` output. The repository's own workflow runs discovery from trusted main and preparation from the tag; an old tagged CLI that cannot prepare must fail rather than silently skip publication. Its npm workflow rejects build metadata because `npm version` strips it.

It does not run `npm publish` - that stays in the publishing workflow, which is the identity npm trusts for provenance - and it does not create the tag or the release. See [the publish workflow](.github/workflows/publish.yml) for the complete sequence, including validation of the tagged CLI's outputs before using them.

If the project has a lockfile, synchronize it after preparation and before publishing (for example, `npm version "$VERSION" --no-git-tag-version --allow-same-version`). `--prepare-publish` updates `package.json` only.

`--dry-run` prints the same decisions and writes nothing, which is how a failing publish job is debugged without publishing.

## The audit gate

`npm audit --audit-level=low` is the right bar and the wrong answer to one case: an advisory with no fixed version upstream, which turns every pull request red for a reason no branch can act on. The response in each repository was a script - six of them, in six repositories, with three different exemption schemas - and the same rule, learned slightly differently in each.

`--audit` is that rule once:

```yaml
- name: Check npm audit
  run: npm run release -- --audit
```

What it enforces:

- **Production is never exemptible.** The `--omit dev` report is judged on its own and any advisory there fails, whatever the allowlist says. The tree that ships is a version to change, not a risk to accept.
- **A dev advisory fails unless an entry names it**, and the entry carries the argument: where the package sits, what input reaches the affected code, when it clears.
- **An entry that stops appearing fails**, so an exemption cannot outlive its reason.
- **An advisory with no GHSA id fails**, because an exemption is a claim about a specific advisory - and "I cannot name this" is not "there is nothing to fix". A waiver matches only a complete GitHub advisory URL (`https://github.com/advisories/GHSA-xxxx-xxxx-xxxx`, with an optional trailing slash); other URLs, queries, and fragments cannot supply an identity.
- **A report that cannot be read fails.** `npm audit --json` writes its own errors to stdout and exits non-zero, so a missing lockfile or an unreachable registry parses as JSON with no `vulnerabilities`. That is not a clean tree, and it must not become one once the exemption list empties out.
- **Production is measured for every exemption.** Any entry, whether `devOnly` is true, false, or omitted, triggers a production report; an advisory in that report is never exemptible. With no entries the second call is skipped, because there is nothing an exemption could be hiding.

An `--audit-omit` run judges only the requested partial tree and refuses a nonempty exemption list. `dev` alone selects the production report; omitting `optional` or `peer`, with or without `dev`, is a different scope and may exclude dependencies that ship. Use the full-tree gate when validating exemptions. Live npm audits explicitly set both include and omit types, overriding inherited npm config and `NODE_ENV` for scope while retaining registry and authentication settings. For npm workspaces, audits include the root and every workspace, not an inherited workspace selection; this also applies to the separate production audit. An audit invoked inside a workspace uses its root lockfile, while a nested independent project uses its own. A workspace declaration with no matching workspaces, or a workspace selector in a non-workspace project's npmrc, fails closed rather than returning a potentially partial result; remove that selector or the empty declaration. Recorded reports are judged as supplied; their scope cannot be verified from the report.

On Windows, live audit searches the audit directory before `PATH` unless `NoDefaultCurrentDirectoryInExePath` is present; explicit `PATH` entries such as `.` still apply. It invokes the selected npm's Node/CLI directly, without a shell, so workspace arguments are never interpreted by `cmd.exe`. It recognizes the standard npm distribution shim (including its global-prefix selection) and two npm-generated global-install shim formats. Matching permits LF or CRLF, extra or missing empty, space-only or tab-only lines, and letter case (cmd.exe treats commands, labels, variable names and paths case-insensitively); every nonblank line must otherwise match a supported template exactly, including indentation and comments. Other npm/Node formatting or behavior changes fail closed until explicitly supported. The shim is read as data, never executed or interpreted. **Any double quote in `PATH` fails the gate**, including ordinary quoted entries and entries containing semicolons: Windows callers can interpret quoting differently, and splitting them could silently choose a different npm or Node. Remove unnecessary quotes (spaces do not require them in `PATH`) and use paths without semicolons, or use `--audit-input` to replay a trusted report. **Any empty `PATH` entry fails the gate** - a leading, trailing or doubled semicolon: cmd.exe reads an empty segment as the current directory, and whether the current directory is searched at all depends on `NoDefaultCurrentDirectoryInExePath`, so an empty entry cannot be mapped to a directory without guessing which rule applies. Write the directory (or `.`) explicitly. A preceding unsupported npm or fallback Node launcher selected by `PATHEXT`, a modified or unsupported shim, missing Node/CLI, or failed prefix lookup also fails the gate (exit 1). Node beside the shim wins; otherwise its fallback is resolved in command-search order and only `node.exe` is supported. Stock Node/npm distributions normally place Node beside npm. Custom wrappers are not interpreted. As with any PATH-based tool, trust the selected npm, its Node executable, the project and npm configuration. POSIX retains its existing `npm` PATH execution.

The exemptions are `scripts/audit-allowlist.json` - or `--audit-config`. A repository without the file has no exemptions:

```json
[
  {
    "id": "GHSA-fc5q-39xc-vjpf",
    "packages": ["picomatch"],
    "devOnly": true,
    "recheckBy": "2027-01-31",
    "reason": "Vulnerable range is <=4.0.7 and 4.0.7 is the newest published version, so no upgrade and no override clears it. It reaches this tree only through the build and test tooling; no production dependency resolves it. The input the advisory needs is a glob pattern this repository writes itself. Clears when a release above 4.0.7 is published."
  }
]
```

`packages` is optional and names the packages the argument covers - an id exempted for `picomatch` says nothing about the same id arriving under `micromatch`. A scoped entry is stale if **any** named package no longer carries that id in the full report, even if another package still does; remove the missing package or, if none remain, the entry. A missing or empty `packages` list is unscoped and becomes stale only when the id disappears entirely. Staleness is checked below as well as above the severity floor; `stale` counts entries, not missing packages. `recheckBy` is required, because a waiver without a review date is the failure mode the date exists for. `devOnly` is optional; even when false or omitted, the entry applies only to findings absent from the production report. The id is the key and `packages` narrows an entry, never widens it.

With `--audit --audit-require-packages`, every exemption must provide a nonempty list of nonempty strings, including expired entries and entries below the severity floor. Missing or empty lists, non-lists, non-string elements and empty strings are usage errors (exit 2); an empty or absent exemption list remains valid. Each string matches a `vulnerabilities` key in the audit report exactly, case-sensitively, without trimming or normalization. Copy the key from the actual report, including for aliases; it may differ from the dependency name in `package.json`. This flag enforces scope, **not npm package-name validation**: even whitespace-only or otherwise invalid npm names are accepted. An exact matching malformed or fabricated report key could therefore be waived; review the allowlist and trust the report source, especially for recorded inputs whose scope cannot be verified. npm's naming rules distinguish legacy and new package names, so applying new-publication rules here could reject legitimate report keys. The flag defaults off, preserving unscoped exemptions. It can be combined with `--audit-require-source` and `--audit-require-severity` when all three bounds are required.

`severity` is an optional, exact advisory rating (`info`, `low`, `moderate`, `high`, or `critical`). Use `--audit --audit-require-severity` to require it on every exemption, including entries below the audit floor; a missing or invalid rating is a usage error (exit 2), while an empty or absent list is valid. This flag defaults off for compatibility. Set it to the reviewed rating to refuse both escalation and downgrade at or above the audit floor until the waiver is reviewed. For a waiver without a source bound, if a GHSA/package appears more than once, every reported rating must match the bound, even when a lower duplicate is below the floor; the highest rating still determines whether the finding is at the floor. An unrecognized advisory rating cannot satisfy a severity-bound waiver. Findings below the floor do not block on severity, but still count for staleness. Without the flag, omitting `severity` preserves the existing severity-agnostic waiver, which will **not** detect escalation: migrating an exact-severity policy requires adding it to every waiver and enabling the flag. The old macro-dash gate matched npm numeric `source` and exact severity; this gate also requires GHSA identity, a review date, rejects stale entries, and never exempts production, so conversion is not a schema-only drop-in. Version 0.14.1 rejects `severity` as an unknown key, so upgrade the package before adding it.

`source` is optional: a positive safe integer matching npm's numeric advisory `source` exactly, for example `"source": 1247710`. With `--audit --audit-require-source`, every exemption must include it, including those below the floor; missing or invalid values are usage errors (exit 2). Empty or absent exemption lists remain valid. Each distinct source at or above the floor needs its own matching waiver for that GHSA and package. Source bounds apply before deduplication, and stale checks use the exact GHSA/source pair for every named package, even below the floor. Different sources can have different reviewed severities; duplicate ratings for the same source must all match when that source reaches the floor. An entry with a severity bound but no source bound still constrains all sources for its GHSA/package. Production remains unexemptible. Without the flag and without `source`, the original GHSA-based policy is unchanged. To preserve an old numeric-and-severity policy, populate both fields and enable both `--audit-require-source` and `--audit-require-severity`. Numeric npm advisory IDs may change when an advisory is updated: a changed source fails the gate and requires review rather than silently broadening the waiver. A GHSA alone can cover multiple numeric sources; do not migrate by GHSA alone when exact numeric matching matters.

For overlapping entries matching the GHSA and package, every applicable severity restriction must match; if any entry is source-bound, every source at or above the floor must have a matching bound entry, even when an unbounded entry also applies. Missing or invalid sources cannot match a source bound. These restrictions apply regardless of entry order.

`advisories` counts findings deduplicated by GHSA/package. `exempted` counts unique allowlist entries selected from full-report findings at or above the floor: after severity and source checks pass, select the first applicable entry if none is source-bound; otherwise select the first matching source-bound entry for each source at or above the floor, ignoring unbounded entries. One entry selected for multiple findings counts once; a finding blocked by either check selects none. This count is not a gate verdict: production findings or stale entries can still fail the audit without changing it.

Exit codes tell the two kinds of failure apart: `1` is a verdict (a finding, a stale entry, an expiry, an unreadable report) and `2` is this tool being asked something it cannot do (an unknown flag, a malformed exemption). A mistyped allowlist must not read as a vulnerability, and a vulnerability must not read as a broken pipeline.

`--audit` composes with `--prepare-publish` and with the tag and release modes, and runs first: a tree that carries an advisory nobody has argued for is not one to stamp a version onto or cut a tag from. `--audit-input` takes a recorded report instead of running npm, and `--audit-prod-input` supplies the production report required when any exemption exists. Together they run no npm at all, so a failing build is replayed offline.

The weekly watcher in a repository that files an issue on failure keeps only the part that renders the report and appends to the issue: `--audit --audit-report` is the verdict, and writing to an issue tracker is a second write surface this tool deliberately does not have.

### `--assert-no-dependencies`

A release job runs with `contents: write`, so the tree carrying the release tool has to be auditable - and the property that makes it so is that this package ships nothing of its own. Three workflows asserted that with an inline `node -e` block; the flag is the same assertion, next to the code that has to keep the promise:

`dependencies`, `peerDependencies`, `optionalDependencies`, and both `bundledDependencies` / `bundleDependencies` count, including names in bundle arrays or object keys. Boolean bundle flags alone do not name dependencies; `true` bundles the declared dependencies, which are checked separately. Development dependencies are allowed. Failure exits 1 and lists the distinct package names; a missing or unreadable installed manifest exits 2.

```yaml
- run: npm run release -- --assert-no-dependencies
```

## The coverage ratchet

`coverageThreshold.global` in `jest.config.js` is a floor: one number that only moves when someone remembers to move it, so it either lags behind real coverage forever or fails an unrelated pull request the moment coverage slips. The half it cannot do is the comparison against the tree the pull request is diffed against - and the shell that did it, with its baseline lookup, its tolerance, its comment and its no-baseline handling, was copied into five repositories.

`--coverage-ratchet` is that gate once:

```yaml
- name: Ratchet the coverage
  run: npx @sasjs/release --coverage-ratchet --coverage-markdown coverage-comment.md
```

It reads the two files every repository already produced: the `coverage/coverage-summary.json` its own test run wrote, and the base commit's copy, downloaded into `coverage-base/`.

What it enforces:

- **A metric more than `--coverage-tolerance` below the base fails the job.** The tolerance is applied to the unrounded difference, because rounding first turns a 0.054pt drop into `-0.05` and lets it pass as unchanged. A drop of exactly the tolerance is unchanged: the rule is "more than". An improvement passes and is reported, so the effective bar tracks the repository without a commit.
- **No baseline fails.** A gate that silently degrades to the fixed threshold is the state this exists to leave behind. `--coverage-missing-baseline skip` covers one case only - a base commit that predates the baseline workflow - and the caller is expected to prove that by checking the workflow file is absent there. Nothing in this tool can verify the claim, so its output says as much: a skip that outlives its reason is an exit-0 no-op, and only the pull request graph can tell you it has. The fail branch's comment asserts a completed lookup found nothing published; a caller that never completed one - a refused token, an API error - replaces that sentence with `--coverage-missing-note`.
- **A malformed report is a usage error, not a verdict.** Invalid JSON, a summary with no `total`, or one of the four metrics missing its `pct` exits `2`, like every other misuse. A mistyped path must not read as a coverage drop, and a coverage drop must not read as a broken pipeline.
- **The comment is the same calculation as the verdict.** `--coverage-markdown` writes the table a reviewer reads, carrying the `<!-- coverage-ratchet -->` marker so a re-run updates the existing comment rather than posting a second one. `--coverage-note` says where the baseline came from, when it is not the base commit itself. A directory the path names is created, and a path that cannot be written is a usage error (exit `2`) rather than a raw `ENOENT` at the exit code a regression returns.

The result is printed as `key=value` lines like every other mode: `coverage` is `ok`, `regressed`, `skipped` or `missing`, with `regressions` and `tolerance` beside it.

### Finding the baseline

The comparison reads two files, so which run to compare against is a separate question - and one every calling workflow used to answer for itself. `--coverage-locate` answers it once and reports three keys: `run-id`, `source` (where that baseline came from, for `--coverage-note`) and `missing` (`fail`, or `skip` when the base commit predates the gate).

```yaml
- name: Find the coverage baseline
  id: coverage-baseline
  env:
    GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
    BASE_SHA: ${{ github.event.pull_request.base.sha }}
  run: >-
    npm run release -- --coverage-locate
    --coverage-base-sha "$BASE_SHA"
    --output "$GITHUB_OUTPUT"

- name: Download the coverage baseline
  if: steps.coverage-baseline.outputs.run-id != ''
  env:
    GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
    RUN_ID: ${{ steps.coverage-baseline.outputs.run-id }}
  run: gh run download "$RUN_ID" --name coverage-summary --dir coverage-base

- name: Ratchet the coverage
  id: ratchet
  continue-on-error: true
  env:
    COVERAGE_NOTE: ${{ steps.coverage-baseline.outputs.source }}
    COVERAGE_MISSING: ${{ steps.coverage-baseline.outputs.missing }}
  run: >-
    npm run release -- --coverage-ratchet
    --coverage-markdown coverage-comment.md
    --coverage-missing-baseline "$COVERAGE_MISSING"
    --coverage-note "Compared against $COVERAGE_NOTE."
```

**Pass every output through `env:`; never write `${{ steps...outputs.x }}` into the `run:` body.** A `run:` body is a shell script, so a value interpolated there is code: a quote in it breaks the quoting of the argument around it and `$( )` or a backtick in it executes. That matters most for `source`, which is the one value that names a commit rather than being a number or one of two words - and it is why the locator refuses to emit anything it cannot vouch for (a sha from the API that is not a sha is a usage error, and `--output` writes no value carrying a newline, since a newline would write a second key into `$GITHUB_OUTPUT`).

What the locator looks for, in order:

1. **The workflow file at the base commit.** Absent, the base commit predates the gate, there is nothing to compare against and the answer is `missing=skip` - decided before any run is listed, so a pull request opened against a pre-gate commit costs one request rather than a walk of the retention window.
2. **A successful run for the base commit itself.** `run-id` names it, and `source` says it is the baseline published for the base commit.
3. **The nearest ancestor of the base commit that has one.** The walk is over the base commit's own history, nearest first, one bounded page of commits - not over the run listing. Selecting by run recency is how a `workflow_dispatch` of an old commit came to be compared against ahead of a nearer ancestor: the run list is ordered by when a run happened, and re-running the workflow on an old commit moves it to the top. The run listing also has to be walked to be filtered, which is the whole retention window for an answer that the commit graph gives in a couple of requests.
4. **Nothing.** `missing=fail`, and the ratchet step refuses rather than passing; the download step is skipped because there is no `run-id` to download.

The locator queries `coverage-baseline.yml`, so the calling repository's workflow file needs that name - the reusable workflow in this repository is named the same for the same reason. It takes `--repo` (default `GITHUB_REPOSITORY`), `GH_TOKEN` or `GITHUB_TOKEN`, and `--api-url` (default GitHub's API; http is accepted on loopback so the tests can answer).

### Gitea

On Gitea the baseline is not a workflow artifact. Gitea's Actions artifact API lists only finalized v4 artifacts, which its runner cannot upload (`@actions/artifact` v2+ reports `GHESNotSupportedError`), so the Gitea convention is a file per commit instead: `coverage-baselines/<commit sha>.json` on a `coverage-baselines` branch, written by the baseline workflow and read back through the contents API. `--coverage-locate` consumes that convention:

- **Host and workflow file follow the host.** `GITHUB_SERVER_URL` that is not github.com (what Gitea Actions sets) selects Gitea, or pass `--host gitea --api-url https://host/api/v1` outside Actions. The workflow probe is `.gitea/workflows/coverage-baseline.yml` at the base commit; the token is `GITEA_TOKEN`, falling back to `GITHUB_TOKEN`.
- **The same order and bounds as GitHub**: workflow file at the base commit (`missing=skip` when absent), then the base commit's own file, then the nearest ancestor in the base commit's history that has one - one bounded page of commits.
- **The summary is written to `--coverage-base`** (default `coverage-base/coverage-summary.json`) during the lookup, because there is no artifact for the caller to download; any summary left there by an earlier run is removed first, so a lookup that finds none leaves nothing stale to compare against. `run-id` is empty on Gitea, so a caller's download step is skipped by its `run-id != ''` condition and the ratchet reads the file the locator wrote.

```yaml
- name: Find the coverage baseline
  id: coverage-baseline
  env:
    GITEA_TOKEN: ${{ secrets.GITEA_TOKEN }}
    BASE_SHA: ${{ github.event.pull_request.base.sha }}
  run: >-
    npm run release -- --coverage-locate
    --coverage-base-sha "$BASE_SHA"
    --output "$GITHUB_OUTPUT"

- name: Ratchet the coverage
  id: ratchet
  continue-on-error: true
  env:
    COVERAGE_NOTE: ${{ steps.coverage-baseline.outputs.source }}
    COVERAGE_MISSING: ${{ steps.coverage-baseline.outputs.missing }}
  run: >-
    npm run release -- --coverage-ratchet
    --coverage-markdown coverage-ratchet.md
    --coverage-missing-baseline "$COVERAGE_MISSING"
    --coverage-note "Compared against $COVERAGE_NOTE."
```

There is no download step on Gitea, and no `gh` in the job: the locator is the whole fetch. The baseline file has to be a jest json-summary report (a `total` entry with the four metrics); a malformed file is a usage error naming the commit rather than a coverage verdict, and the summary is written to disk without touching the step outputs, so its contents cannot reach the shell.

### Publishing the baseline

The baseline is the half that has to run on the default branch. `sasjs/release` carries it as a reusable workflow, so a repository states its own build rather than copying the pipeline:

```yaml
name: Coverage baseline

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  # Deliberately not cancel-in-progress: a baseline is per commit, and a pull
  # request based on that commit needs it after a newer commit on main has
  # landed.
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: false

jobs:
  baseline:
    # A tag is not a pin: the estate's action-pins check demands a commit for every
    # external `uses:`, reusable workflows included. Take the SHA of the release you
    # are on and say which one it is in the comment.
    uses: sasjs/release/.github/workflows/coverage-baseline.yml@<40-character sha> # v0.18.0
    with:
      runs-on: ubuntu-latest # the image this repository's pull request job uses
      node-version: 22 # and its Node version: both are required, with no default
      build-command: npm run build
```

The inputs are the axes the five copies differed on - the node version and the npm pin among them - plus `runs-on`, which none of them could express because each hardcoded its own image into its own job (`sasjs/adapter` on `ubuntu-22.04`, the rest on `ubuntu-latest`). Both toolchain inputs are required, with no default: a coverage percentage belongs to the toolchain that computed it, so a baseline from a different image or a different Node is not comparable with the head it is measured against. A floating label narrows that window rather than closing it - `ubuntu-latest`, or `lts/krypton` within a major, can be resolved differently a month later, and the baseline artifact is kept for 90 days - so a repository that wants the guarantee pins an image in its pull request job as well, and passes the same one here. The input's job is to make that value explicit rather than inherited. `vscode-extension` measures both halves on `lts/krypton` rather than 22, so a single reusable workflow cannot know either value: a default would give a caller whose head uses one image or Node version a baseline from another, and `ubuntu-latest` is a moving target besides. The rest follow the copies: `pre-install-command` (empty; `npm install -g npm@12.2.0`, or a script that verifies the npm it puts on PATH), `install-command` (`npm ci`), `setup-command` (empty; `sudo apt-get install -y doxygen`, or `npm run setup`), `build-command` (empty), `test-command` (`npx jest --config=jest.config.js --silent --runInBand --ci --coverage`) and `timeout-minutes` (`30`). The test command has to write `coverage/coverage-summary.json`, which the workflow publishes as the `coverage-summary` artifact with 90-day retention.

`concurrency` stays in the caller: a called workflow cannot be given a concurrency group by its caller, and its `github.workflow` context is the caller's name. That is the one block a repository keeps, and it is there because a cancelled baseline leaves a commit with no baseline at all.

## Signed releases

The OpenSSF scorecard's Signed-Releases check takes the **newest five releases**, ignores any of those that attach no assets, and scores what is left: a release with a provenance attestation (`*.intoto.jsonl`) scores 10, one with a detached signature (`.asc`, `.minisig`, `.sig`, `.sign`, `.sigstore`, `.sigstore.json`) scores 8, and the result is the average over the releases it scored.

Two consequences worth expecting rather than discovering:

- **The score climbs one release at a time, by `10 / n`**, where `n` is how many of the newest five carry assets. With five asseted releases that is 2 after the first signed one and 10 after the fifth; with three it is 3, 6, 10.
- **The window is the newest five releases, not the newest five with assets.** A release inside that window with no assets is skipped rather than replaced by an older one, so a project whose five most recent releases attach nothing reports nothing at all - even if older releases were signed. Attaching a tarball is the prerequisite for the check to have an opinion.

GitHub's `actions/attest-build-provenance` produces the 10-scoring bundle from OIDC, and the file it writes carries no extension of its own - so the rename is the step everyone gets wrong, and it happens in exactly one place: here.

```yaml
jobs:
  publish:
    permissions:
      contents: write     # the release and its assets
      id-token: write     # the OIDC token the statement names
      attestations: write # the attestation record
    steps:
      - uses: sasjs/release/.github/actions/attest-assets@<40-character sha> # v0.19.0
        id: attest
        with:
          version: ${{ steps.prepare.outputs.version }}
          subject-path: dist/*.tgz

      - run: |
          npm run release -- --attach "$TAG" \
            --asset dist/sasjs-thing.tgz \
            --asset "${{ steps.attest.outputs.bundle-path }}"
```

A composite action cannot grant its own permissions, so the job states them, and an attestation fails without both of the last two. `subject-path` must name the files the release attaches, byte for byte: attesting a rebuild attests something the release does not contain. A leading `v` on the version is dropped, so `version: v1.2.3` and `version: 1.2.3` both produce `provenance-1.2.3.intoto.jsonl`.

The action refuses to report a path it did not write, and refuses an empty version: a zero-byte asset attached to a release looks like a success in the step log and scores nothing.

## Permissions

The whole release is one credential: a token that may write contents on the repository. No branch is written, nothing is committed, and no workflow-file change is involved.

| What | Permission | Why it is needed |
| --- | --- | --- |
| Create the release | `contents: write` (GitHub, Gitea), Developer or the job token (GitLab) | creating a release is a write on the repository |
| Create the tag | the same grant | the forge creates the tag from `target_commitish` (GitHub, Gitea) or `ref` (GitLab), so the job needs no git credentials and does not run `git push` |
| Upload assets | the same grant | attached to the release |
| `npm publish` with OIDC | `id-token: write` | stays in the calling workflow, so provenance names the package's own repository |

A release therefore needs **one** call and no checkout credentials at all:

```bash
# the host creates the tag at this commit and the release in one call
npx @sasjs/release --host github --release
```

`--tag --push-tag` exists for the case where the tag must exist before the release does - building artefacts from it in a later job, for instance - and it costs a git credential. The minimal path does not use it.

A `permissions` block that grants `contents: write` to the release job is the same grant the release toolchain already asks for; what is lost is the app token that exists only to push a release commit.

## The version rule

`feat` is a minor, `fix`/`perf`/`refactor` a patch, `!` or a `BREAKING CHANGE:` footer a major - except before 1.0.0, where a breaking change is the minor. Anything else (`docs:`, `chore:`, `ci:`) is not a release, and if nothing classifies the tool says so and exits 0. `--level` covers a repository whose history is not conventionally formatted.

## GitHub

The repository ships a composite action, so a workflow is a step rather than a script:

```yaml
permissions:
  contents: write # the tag and the release
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<sha>
        with:
          fetch-depth: 0 # the range is classified from tags; a shallow clone sees one commit
      - uses: sasjs/release@<sha>
        with:
          args: --tag --push-tag --host github --release
        env:
          GH_TOKEN: ${{ github.token }}
```

`fetch-depth: 0` is not optional: with a shallow clone there are no tags, every commit looks unreleased, and the version is invented.

## Gitea

Gitea Actions runs the same action, but the token and API base come from Gitea:

```yaml
- uses: sasjs/release@<sha>
  with:
    args: --tag --push-tag --host gitea --release --api-url ${{ gitea.server_url }}/api/v1
  env:
    GITEA_TOKEN: ${{ secrets.GITEA_TOKEN }}
```

A tag created by the Actions user does not fire `on: push: tags` on Gitea, so any workflow that should react to a release (docs, a demo site) has to be dispatched from the same job.

## GitLab

No action syntax, so call the package directly. On a self-hosted instance, point `--api-url` at it:

```yaml
release:
  image: node:22
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  script:
    - npx --yes @sasjs/release --host gitlab --release
        --api-url "$CI_API_V4_URL" --repo "$CI_PROJECT_PATH"
        --token-env CI_JOB_TOKEN --output release.env
        --asset-link "app.zip=$CI_PROJECT_URL/-/jobs/artifacts/$CI_COMMIT_SHA/download?job=build"
  artifacts:
    reports:
      dotenv: release.env
  variables:
    GIT_DEPTH: '0' # GitLab clones 20 commits deep by default
```

### Assets

`release.assets` in the project's `sasjs/sasjsconfig.json` names the files a release
attaches:

```json
{
  "release": {
    "assets": [
      {
        "path": "sasjsbuild/server.json.zip",
        "name": "macro-dash-server.json.zip",
        "label": "SASjs Server App"
      }
    ]
  }
}
```

`path` is relative to the repository root and `label` is what a reader sees on the
release page. `name` is what the file is published as, which matters because an
asset is served from `<repo>/releases/latest/download/<name>`: a build output named
after its target (`sasjs cb -t sas9` writes `sasjsbuild/<deployScriptFilename>`) is
published under the name a page already links to, with no copy to rename it first.
Without `name` the file keeps its own.

The files are attached in the order given.

`--config <path>` reads the same list from another file, which may also be a bare
array of paths.

### Where a run is publishing

A release in CI does not have to be told which forge it is on. `GITLAB_CI`, or
`GITHUB_ACTIONS` together with `GITHUB_SERVER_URL`, names it - and `GITHUB_REPOSITORY`
names the repository, so `--host` and `--repo` are only for a run outside CI, or for
overriding what the environment says.

    $ GITHUB_ACTIONS=true GITHUB_REPOSITORY=sasjs/macro-dash sasjs-release --show-context
    host=github api=https://api.github.com repo=sasjs/macro-dash

A `GITHUB_SERVER_URL` that is not github.com means gitea, at `<server>/api/v1`. The
token is the variable named for the host (`GH_TOKEN` for github), falling back to
`GITHUB_TOKEN`, which every Actions run already has.

### Attaching after the release

An artefact sometimes cannot exist when the release is cut - macro-dash stamps the
version into the streamed page, so its files are built from the tag that was just
made. `--attach` is the other half for that shape: no commits are read, nothing is
tagged, and the same `release.assets` list goes to the release that exists.

```yaml
- run: npx sasjs-release --attach "$TAG" --host github
  env:
    GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

`--dry-run` names the files without sending them, and a tag with no release is
refused by name rather than reported as an empty upload.

### What a draft names, and what is reused

On GitHub, a draft release creates **no tag**: the tag is created from
`target_commitish` when the draft is published. That is what makes "cut first,
build second" safe there - a run that dies after the cut burns no version, and
the next run re-classifies the same commits to the same one. (Gitea and GitLab
create the tag with the release, so a draft there already names one.)

On GitHub, a release with a full-sha `target_commitish` is reused only when it
names the commit being released, so a shallow checkout is enough to compare it.
A `target_commitish` that is not a sha (the branch name a release made
in the web UI stores) cannot be compared with what the release held, so it is
reused as before. Gitea and GitLab reuse an existing release as they always
have: the identity check is GitHub-only, where these draft semantics were
measured.

- **same commit** - it is the previous run's draft, and this run finishes it
  (`a release for this tag already exists: finishing it`);
- **another commit, still a draft** - the run refuses without deleting or
  replacing the draft. Inspect its notes and assets, then coordinate with its
  owner: finish it from its commit or explicitly remove it before retrying. This
  changes earlier automatic retries: a later commit no longer silently replaces
  an abandoned draft;
- **another commit and published** - the tag is taken. The run refuses
  (`a published release for vX already names <sha>, and this run releases <sha> -
  refusing to attach this build to it`) rather than attaching today's files to
  yesterday's release.

The lookup and creation are not atomic. Another writer can create or change a
draft after discovery; coordinate concurrent release writers. A lookup error can
also be treated as a miss by the existing retry logic. This protection is not a
strict identity check for branch or short-sha targets and is not sufficient by
itself to establish provenance.

On GitHub, and only there, the tag itself is checked before anything is created:
GitHub ignores `target_commitish` once the tag exists, so a release created for a
tag that already names another commit would point at that commit while the run
said it released this one. The run asks for the tag ref (peeling an annotated
tag to the commit it holds) and refuses by name when that names a different
commit. The ref endpoint is the one asked because a missing ref is a plain 404
there, while `/commits/<ref>` answers 422 for the same thing - the state every
release starts in, since the create is what makes the tag.

Gitea and GitLab are not checked: neither passes an identity, and their `ref` is
documented as used only when the tag does not exist, so the tag-already-exists
case - and the silent attachment to an older commit it allows - is still open on
those hosts.

The cut is told which kind of release it is: `--no-assets` cuts one whose files are not
on disk yet, so a config naming them is expected rather than a mistake. Without it,
the same config refuses before anything is tagged. `--no-assets` requires `--draft`,
because a release published before its files exist is one whose download links answer
404 until an attach finishes.

`--attach` uploads the list, reads the release back to check it holds what the config
names, and then publishes the draft - so a release that fails to attach stays
invisible instead of advertising downloads that answer 404. `--keep-draft` leaves it
drafted for a later step to publish.

For strict GitHub verification, add `--verify-assets`: every configured asset must have state `uploaded`, its size must match, and its GitHub `sha256:` digest must equal the snapshot bytes. Before uploading anything, strict mode snapshots all local files sequentially into a private temporary directory and checks every already-present named asset. Files are read at different times, not as an atomic filesystem snapshot; avoid changing build outputs during the run. It hashes and uploads the same in-memory bytes for each missing asset, and checks the snapshot against its original hash first. One file is buffered at a time, but very large files can exceed memory, and disk space is needed for all snapshots. Temporary files are removed on normal success or failure; abrupt termination can leave them behind.

A missing or unsupported digest fails closed, including older assets for which GitHub does not provide one. No remote asset is deleted or overwritten; resolve mismatches manually. An upload or later check can fail after earlier uploads succeeded, leaving those assets in place. Only configured assets are checked; other existing assets can also become public when a draft is published. The release and asset lists are paginated, redirects are rejected, and the upload endpoint must match the selected repository and release ID. Strict mode re-reads the release by ID before the first upload and after final asset verification, checking its tag and draft status; on the draft path this last read is immediately before publishing. This is not atomic: GitHub provides no conditional operation tying those reads and the asset checks to uploads or the publication PATCH. A concurrent writer can change the release or its assets between checks and writes; coordinate or exclude concurrent writers. A failed post-PATCH confirmation cannot undo publication.

Strict requests explicitly send `X-GitHub-Api-Version: 2022-11-28`, including to custom GitHub-compatible endpoints; an endpoint that does not support this version may reject them. The version header does not guarantee a digest exists, and older assets or unsupported hosts still fail verification.

To recover a draft after an interrupted npm publish, rebuild the identical assets from the tag and run `--attach "$TAG" --verify-assets --keep-draft` before npm publish. Then run `--attach "$TAG" --verify-assets` after npm publish succeeds **or was already published**: it verifies again and publishes the draft. Gate this last step on tag discovery and successful preparation, not on `publish=true`, so an npm-already-published retry still finalizes. A rebuilt file that differs must not replace the original automatically. Strict verification is opt-in and does not change the default attach behavior or other hosts.

### Coming from `semantic-release`

A `.releaserc` is still read - after `sasjsconfig.json`, never instead of it - so a
repository can migrate one release at a time. The list is the same `{ path, label }`
pairs, under a `plugins` entry:

```json
{ "plugins": [ ["@sasjs/release", { "assets": [ ... ] }] ] }
```

An entry still named `@semantic-release/github` is read too, and the run says to
rename it. Moving the list into `sasjsconfig.json` is the end of the migration:
after that the `.releaserc` is gone, and `semantic-release` plus its plugins can
come out of `devDependencies`.

What this will not do is write `CHANGELOG.md`: the release page is the changelog,
generated from the commits the tag covers, so a repository that wants the file keeps
generating it from the release notes.

GitLab releases carry links rather than uploaded files, which is what `--asset-link` is for; the usual link is the job artifact of the build that just ran. GitLab does not accept `Authorization: Bearer`, so the token goes in `PRIVATE-TOKEN`, or in `JOB-TOKEN` when it is `$CI_JOB_TOKEN` - which needs no personal token at all. `--token-header` overrides the choice.

## Adapters

`publish()` has one small function per host, because the shapes genuinely differ:

- **GitHub** - `POST /repos/{repo}/releases`, then each asset to the `upload_url` in the response (with the `{?name,label}` template stripped).
- **Gitea** - `POST {api}/repos/{repo}/releases`, multipart to `.../releases/{id}/assets`, and a `PATCH` for the body, because Gitea stores what it is given.
- **GitLab** - `POST {api}/projects/{path}/releases` with `ref` (the tag is created from it when missing), then `.../releases/{tag}/assets/links` per link.

A new host is one function plus an entry in `HOSTS`.

## Development

```bash
npm test              # fixtures: real git repositories, and a stub host
npm run test:coverage # the same suite with a floor: 97% lines, 69% branches
npm run test:mutate   # breaks each guard and requires the suite to notice
npm run test:live -- --repo <sandbox>   # the forge itself, creating and deleting
```

The fixtures are real git repositories built per test, so the bump rules, the tag prefix, the path filter, prereleases and the re-run path are exercised against git rather than a mock. The host adapters are exercised against a stub HTTP server that records the requests.

Three kinds of test, because they fail differently:

- **Fixtures** prove the logic. They run on every push, on Node 20, 22 and 24 - the versions callers use.
- **Mutation** proves the fixtures bite. Each entry in `scripts/mutate.mjs` breaks one guard in a copy of `release.mjs` - the shallow-clone refusal, the branch gate, the 404 branch, the draft flag, an unknown flag, the local tag, the breaking-change rule, the stamp, the version check, the find-before-create - and the suite has to fail. A mutant that survives is a property nothing checks.
- **The live contract** proves the *stubs* are right. It creates a draft release, uploads an asset, publishes it, re-runs to check the re-runnable path, and deletes everything again, against a sandbox repository. It is the only test that notices the forge changing, so it runs weekly rather than per pull request.

  The schedule lives in the sandbox repository (`sasjs/sandpit`), not here: that repository's own token can write to itself, so the check needs no secret, and a release tool that needed a long-lived token to test itself would be arguing against what it exists for. `.github/workflows/live-contract.yml` there checks this repository out and runs `node tool/scripts/live-contract.mjs --repo ${{ github.repository }}`.

The live contract has earned its keep three times over: GitHub's by-tag endpoint does not return **draft** releases (so a drafted release could never be found again), a **draft** does not create its tag until it is published, and `git describe` answers with the wrong tag when two name the same commit - which is exactly the state a finished release leaves.
