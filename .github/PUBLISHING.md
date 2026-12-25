<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org> -->
# Publishing Tersy for VS Code

Use the Actions tab on main. Pushes and tags never publish the extension.

| Workflow | Result |
| --- | --- |
| test.yml | Build the compiler from source, test the extension and save a verified VSIX and SHA256SUMS. |
| prerelease.yml | Package a Marketplace preview and publish the same file to a GitHub prerelease. |
| publish.yml | Publish a stable Marketplace version and create a GitHub release. |

## One-time setup

Create the production environment in GitHub settings and restrict deployments to main. In [Marketplace publisher management](https://marketplace.visualstudio.com/manage), select Tersy and add two Trusted Publishing policies.

| Owner | Repository | Workflow | Environment |
| --- | --- | --- | --- |
| tersy-org | vscode-extension | prerelease.yml | production |
| tersy-org | vscode-extension | publish.yml | production |

The publisher remains Tersy. The extension author is Alexandru. Marketplace uses GitHub OIDC. GitHub Releases uses the automatic repository token.

## Publish

1. Update the changelog and package version on main. A version entered during dispatch overrides the packaged version for that run only.
2. Select a channel and run the workflow. Use a new numeric version for each upload, for example 0.3.0 for a preview and 0.4.0 for the next stable release. The Marketplace does not accept a version suffix such as -rc.1.
3. For a dry run, select **Test and package only**. This skips publication and does not test Marketplace authentication.
4. For a public build, leave that box unchecked. Approve deployment if required.

If GitHub release creation fails after Marketplace succeeds, re-run failed jobs to reuse the original VSIX. Artifacts expire in 14 days.

See [Microsoft’s publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension).
