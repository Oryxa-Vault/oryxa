# Oryxa viewer

The viewer is a small React application that builds to one self-contained HTML
file. Rust embeds that generated file, so `oryxa serve` still ships a single
binary with no static-file server and no runtime Node.js dependency.

```bash
npm install
npm run typecheck
npm run build
```

Commit `dist/index.html` whenever the source changes. The shell, composer,
reasoning disclosure, and activity motion adapt the MIT-licensed DeepSeek
Harness frontend; see the repository-level `THIRD_PARTY_NOTICES.md`.

