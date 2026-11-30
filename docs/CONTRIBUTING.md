# Contributing Guidelines & Developer Standards
## MsikaFlo — Engineering Workflow & Quality Assurance

**Developer Organization:** Indelible Technologies  
**Target Branch:** `main`  
**Version:** 2.5.1  
**Date:** November 2026  

---

## 1. Code of Conduct & Core Standards

We hold code quality, security hygiene, and documentation to rigorous enterprise standards. All contributors and maintainers are expected to uphold a collaborative, professional, and respectful development environment.

---

## 2. Git Branching Strategy

MsikaFlo employs a strict Git Feature Branching model:

```mermaid
gitGraph
    commit id: "v2.5.0 Release"
    branch feature/biometrics
    checkout feature/biometrics
    commit id: "feat: add fido2 handshake"
    commit id: "fix: handle timeout"
    checkout main
    merge feature/biometrics id: "Merge PR #42 into main"
    branch fix/receipt-canvas
    checkout fix/receipt-canvas
    commit id: "fix: prevent canvas cut"
    checkout main
    merge fix/receipt-canvas id: "Merge PR #43 into main"
```

### Branch Naming Conventions:
- `feature/<short-description>`: New functional capability (e.g. `feature/ai-visual-product-finder`).
- `fix/<short-description>`: Bug fix or resolution of defect (e.g. `fix/receipt-paper-cut`).
- `refactor/<short-description>`: Structural code improvements with no change in functionality.
- `chore/<short-description>`: Dependency bumps, build script tweaks, or documentation updates.

*Direct pushes to `main` are strictly forbidden. All code must enter via Pull Request.*

---

## 3. Conventional Commits Standard

Commit messages must adhere strictly to the [Conventional Commits v1.0.0](https://www.conventionalcommits.org/) specification:

```
<type>(<scope>): <short imperative summary>

[optional detailed body explaining why this change was made]

[optional footer referencing issue or breaking changes]
```

### Allowed Types:
- `feat`: A new feature for the user or system.
- `fix`: A bug fix.
- `docs`: Documentation changes only.
- `style`: Formatting, missing semi-colons, whitespace (no code change).
- `refactor`: A code change that neither fixes a bug nor adds a feature.
- `perf`: A code change that improves execution speed or bundle weight.
- `test`: Adding or correcting tests.
- `chore`: Maintenance tasks, package configuration.

### Examples:
- `feat(auth): integrate FIDO2 WebAuthn passkey assertion verification`
- `fix(pos): resolve offline queue race condition during reconnect`
- `style(sidebar): rename POS Terminal to POS in navigation`

---

## 4. Code Standards & Style Guidelines

### 4.1 TypeScript Safety
- **Strict Mode Enforced:** No explicit `any` types. All entities and function signatures must be typed.
- Run `npm run build` or `npx tsc -b` inside `frontend/` to ensure zero compilation errors.

### 4.2 Linter & Formatter Hygiene
- We use `oxlint` for high-speed, zero-config linting:
  ```bash
  cd frontend
  npm run lint
  ```

### 4.3 Styling with Tailwind CSS v4
- Use utility classes cleanly. Avoid inline `style={{ ... }}` unless computing dynamic canvas dimensions.
- Ensure dark mode classes (`dark:...`) are provided for every component to maintain theme consistency.

---

## 5. Pull Request (PR) & Review Workflow

1. **Fork or Branch:** Create a branch from `main` using the appropriate prefix.
2. **Commit Often:** Use atomic, conventional commits.
3. **Verify Locally:**
   ```bash
   cd frontend
   npm run lint
   npm run build
   ```
4. **Open Pull Request:**
   - Link the relevant issue or requirement ID from [docs/SRS.md](file:///C:/MsikaFlo/docs/SRS.md).
   - Provide before/after screenshots for visual UI changes.
5. **Code Review:** At least one peer review from an **Indelible Technologies** maintainer is required before merging.
6. **Squash & Merge:** Maintainers squash PRs into a single clean commit on `main`, automatically triggering the Firebase Hosting deployment action.
