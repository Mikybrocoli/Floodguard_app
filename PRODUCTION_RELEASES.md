# Production, updates, and versioning

## Run the production website on Windows

From PowerShell:

~~~powershell
Set-Location 'D:\!-Research\02_Xu_ly\baha_floodguard_app'
.\build_prod.ps1
.\start_prod.ps1 -BindHost 127.0.0.1 -Port 8000
~~~

Open http://127.0.0.1:8000. Keep the PowerShell window open while serving. Use -BindHost 0.0.0.0 only when the host must accept connections from another machine, and put a TLS reverse proxy and firewall in front of it for internet access. Configure .env first and keep secrets out of Git. For Docker, see docker compose up -d --build in DEPLOYMENT.md.

The build script prepares the data bundle, builds the frontend, and runs the existing backend security and integration suites. Start the server only after it prints BUILD_PRODUCTION_SUCCESS. Check http://127.0.0.1:8000/api/health and /api/ready after startup. Stop the local server with Ctrl+C.

## Version policy

Use Semantic Versioning: MAJOR.MINOR.PATCH.

- PATCH: backward-compatible bug or security fix.
- MINOR: backward-compatible feature.
- MAJOR: breaking API, data, or operator workflow change.

The canonical application version is APP_VERSION in backend/app/core/config.py. For each release, update it together with the frontend version in frontend/package.json and the matching root version in frontend/package-lock.json. Update visible version labels in the README and export UI when they display the application version. Add a dated entry to CHANGELOG.md. Do not use the in-memory data_version counter as the application release version.

## Record and publish an update

1. Review the source diff and the Security Reviewer skill at ../../.agents/skills/security-reviewer/SKILL.md for web/API changes. Incident photos under backend/data/operational/incident_photos/ are excluded from Git and Docker builds. Removing tracked photos from the current revision preserves local files but does not erase earlier Git history or existing container images; restrict access to those copies separately.
2. Update the version and add a changelog entry describing user-visible changes, fixes, and any operator action needed.
3. Build the production bundle with .\build_prod.ps1; resolve any failure before release.
4. Commit the reviewed change. Create a version tag and push both commit and tag:

~~~powershell
git add <reviewed-files>
git commit -m "Release vX.Y.Z"
git push origin <branch>
# Wait for Production CI to pass on this exact commit before publishing its tag.
git tag -a vX.Y.Z -m "BaHa-FloodGuard vX.Y.Z"
git push origin vX.Y.Z
~~~

5. The workflow at .github/workflows/publish-release.yml in this application repository creates a GitHub Release with generated notes when a vX.Y.Z tag is pushed. It requires an existing remote tag and does not run CI itself. The configured origin is https://github.com/Mikybrocoli/Floodguard_app.git (private); verify with git remote get-url origin before pushing. To receive release notices, sign in to GitHub, open the repository Watch menu, choose Custom, and enable Releases. These notices follow published releases; individual commits do not automatically publish a release. Delivery depends on your GitHub notification settings.
6. For a deployment, build and start the tagged source on the server, then check /api/health and /api/ready. Keep the prior release tag and a database backup so you can roll back.

## Roll back

Stop the server, check out the previous known-good tag, rebuild, and restart. Restore an operational database backup only if the new release changed data incompatibly; take a backup before upgrades and never overwrite the only backup. Record the rollback in the changelog or release notes before the next release.
