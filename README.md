# LemmyAO

A forked client of WebAO for the Attorney Online roleplaying chatroom, written in TypeScript. Works with any AO server that supports WebSockets.

**Live Client:** [https://webao.miku.pizza/](https://webao.miku.pizza/)

## Prerequisites

- [Bun](https://bun.sh) - runtime, bundler, test runner

## Local development

```bash
# Install dependencies
bun install

# Run the dev server (hot reload, http://localhost:8080)
bun run dev

# Run the test suite
bun test

# Run the linter
bun run lint

# Produce a production build in ./dist
bun run build
```

## Character formats

Courtroom characters can be more than sprite sets:

- [MMD (3D) characters](docs/MMD.md) — `.pmx` models with `.vmd` motions,
  rendered with Babylon.js.
- [Spine characters](docs/SPINE.md) — skeletal 2D characters
  (`data.json` + `data.atlas` + texture), rendered with PIXI, plus the
  ShinyColors costume viewer in Settings.

Both runtimes are downloaded lazily: 2D-only sessions never load them.

