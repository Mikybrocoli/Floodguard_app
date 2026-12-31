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

1. Review the source diff and the Security Reviewer skill at ../../.agents/skills/security-reviewer/SKILL.md for web/API changes.
2. Update the version and add a changelog entry describing user-visible changes, fixes, and any operator action needed.
3. Build the production bundle with .\build_prod.ps1; resolve any failure before release.
4. Commit the reviewed change. Create a version tag and push both commit and tag:

~~~powershell
git add <reviewed-files>
git commit -m "Release vX.Y.Z"
git tag -a vX.Y.Z -m "BaHa-FloodGuard vX.Y.Z"
git push origin <branch>
git push origin vX.Y.Z
~~~

5. The GitHub Actions workflow creates a GitHub Release and generates release notes when a vX.Y.Z tag is pushed. To receive update notices, sign in to GitHub, open the repository Watch menu, choose Custom, and enable Releases. The workspace currently has no Git remote configured; set origin to the intended GitHub repository before using push commands. No remote or notification destination is assumed here.
6. For a deployment, build and start the tagged source on the server, then check /api/health and /api/ready. Keep the prior release tag and a database backup so you can roll back.

## Roll back

Stop the server, check out the previous known-good tag, rebuild, and restart. Restore an operational database backup only if the new release changed data incompatibly; take a backup before upgrades and never overwrite the only backup. Record the rollback in the changelog or release notes before the next release.
