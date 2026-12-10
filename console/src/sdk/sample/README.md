# The sample

A harbour that is not there: two domains, three widgets and numbers that are all made up. The engine runs on it with
nothing of any other system's. Here, or with the engine's folder copied to an empty one:

```sh
npm start --prefix sdk/sample                                  # its page, at http://127.0.0.1:5300
npm run agents --prefix sdk/sample -- <folder>                 # its agents' half, put in <folder> (a whole path)
```

`<folder>` is a plugin for Claude Code (`claude --plugin-dir <folder>`). Any other harness takes the server alone:
`node <folder>/agents/server.mjs`. What an agent puts in by it is on the page within seconds, and on the page's Plugins
board (its menu, Settings, Plugins) a person says it is right, or puts it back.
