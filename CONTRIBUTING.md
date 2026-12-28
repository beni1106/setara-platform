# SETARA Contribution Guide

## 1. Branch Strategy

main:
Stable and release-ready code.

develop:
Main integration branch for team development.

Feature branches:

feat/frontend/<task>
feat/backend/<task>
feat/agent/<task>
chore/devops/<task>

Bug fixes:

fix/<scope>/<task>

Documentation:

docs/<task>

## 2. Development Workflow

1. Update local develop branch.
2. Create a feature branch from develop.
3. Work only within your assigned scope.
4. Test your changes locally.
5. Commit changes.
6. Push your feature branch.
7. Open a Pull Request targeting develop.
8. Address review feedback.
9. Merge after required checks pass.

## 3. Commit Convention

Use Conventional Commits.

feat: new feature
fix: bug fix
chore: maintenance
docs: documentation
refactor: code restructuring
test: tests
ci: CI/CD changes
build: build configuration

Examples:

feat: add product catalog endpoint
fix: correct order validation
chore: update docker configuration
docs: update architecture documentation
ci: add rust validation workflow

## 4. Pull Request Rules

- All feature work targets develop.
- Do not push feature changes directly to main.
- Do not force-push shared branches.
- Keep pull requests focused.
- Include testing results.
- Explain database migration impacts.
- Explain API contract changes.
- Never commit secrets or .env files.

## 5. File Ownership

Frontend:
apps/web/

Backend:
apps/core-api/

AI Runtime:
apps/ai-runtime/

Infrastructure:
infrastructure/
.github/
docs/devops/

API contracts:
contracts/
docs/api/

Coordinate cross-service changes with the relevant engineer.

## 6. Required Local Checks

Rust:

cargo fmt --check
cargo check
cargo clippy

Frontend:

npm ci
npm run lint
npm run build

Run applicable tests before opening a pull request.

## 7. Database Rules

- SQL migrations must be committed.
- Never edit an already-applied migration.
- Create a new migration for schema changes.
- Never commit database credentials.
- Development seed data must not contain real customer data.
