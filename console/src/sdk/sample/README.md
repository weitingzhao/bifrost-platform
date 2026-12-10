# The sample

A harbour that is not there: two domains, three widgets and numbers that are all made up. The engine runs on it with
nothing of any other system's.

Its agents' half, in an empty folder:

```sh
cp -R <bifrost-platform>/console/src/sdk .      # all of it: agents/ and sample/ alone do not build
npm install vite
node sdk/agents/install.mjs sdk/sample/system.ts harbour
```

`harbour` is a plugin for Claude Code (`claude --plugin-dir harbour`). Any other harness takes the server alone:
`node harbour/agents/server.mjs`.
