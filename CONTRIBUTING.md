# Contributing

Thanks for your interest in improving vite-plugin-multi-html!
This guide gets you set up and explains how the project is put together.
If anything here is unclear, opening an issue to ask is welcome.

## Getting set up

Use Node.js 22.18 or newer in the 22.x line, or 24.11 or newer. The package itself supports 22.12, but the build tools need more.
Then install the dependencies:

```sh
npm install
```

This repository uses npm. Commit package-lock.json with dependency changes. `vite-lowest` is an alias for the lowest supported Vite. Raise it only together with the `vite` range in `peerDependencies`.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run build` | Bundle ESM/CJS and type declarations with tsdown |
| `npm run test` | Run the tests once with vitest (`npm run test:watch` to keep them running) |
| `npm run test:coverage` | Run the tests with a coverage report |
| `npm run test:package` | Pack the package and load it with the lowest and the latest Vite (needs `npm run build` first) |
| `npm run test:release` | Test the script that picks the next version |
| `npm run typecheck` | Type-check with `tsc --noEmit` |
| `npm run check` | Format and lint, writing the fixes (Prettier and ESLint) |
| `npm run ci` | The same checks without writing |
| `npm run verify` | Everything CI and the release workflow run, in order |

Before opening a pull request, make sure the full set passes:

```sh
npm run verify
```

## How it is put together

[docs/DESIGN.md](./docs/DESIGN.md) describes the modules, the URL rules and the reasons behind them. Update it when a change makes it wrong.

The core stays free of runtime dependencies and does not take on features of the compatibility layer.

## Conventions

- Formatting is Prettier and linting is ESLint. `npm run check` handles both.
- Unit tests live next to the code as `src/*.test.ts`. Tests that need Vite live in `test/` and run on the lowest and the latest supported version.
- Examples in the README are built by `test/readme.test.ts`. Put the file name after the language of the code fence, as in ` ```html index.html `, and show an output as `dist/...` or an error as `text error`.
- Comments and docs are in English and kept brief.

## Pull requests

Keep each change focused and add tests for any new behaviour.

## Releasing (maintainers)

Run the `release` workflow from `main`. Pass a bump (`patch`, `minor`, `major`, `prerelease`) or an explicit version such as `2.1.0` or `v2.1.0-rc.0`.

The workflow checks and builds the selected version, pushes the version commit and tag together, publishes to npm through trusted publishing, then creates the GitHub Release. Configure the trusted publisher on npmjs.com under **Settings → Publishing access → Trusted publishers → GitHub**. Set the workflow file to `release.yml`. The workflow pushes with a GitHub App, configured by the variable `RELEASE_APP_CLIENT_ID` and the secret `RELEASE_APP_PRIVATE_KEY`.

To resume after the tag was pushed, dispatch the workflow with the latest tag as an explicit version. It uses the tagged commit, skips a version already on npm, and leaves an existing GitHub Release in place.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](./LICENSE).
