# AI Canvas: app source

This folder is the whole app: a Python standard-library server and a no-build vanilla JavaScript front end. To run it, see the [main README](../README.md).

| File | What it does |
| --- | --- |
| `server.py` | Local HTTP server bound to 127.0.0.1: projects, assets, generation, run ledger, ComfyUI, MCP, security guards |
| `hub.py` | Provider catalog and VidLab integration (models, parameters, prices, quotes) |
| `comfy_runner.py`, `comfy_maps.py` | Local ComfyUI: discover, start/stop, workflows, cancel, reference maps |
| `mcp_client.py`, `local_cli.py` | MCP servers and local CLI prompt writers |
| `index.html` | App shell |
| `app.js` | Canvas: media, selection, groups, regions, frames, projects |
| `studio.js` | Prompt bar, chat, settings, references, runs |
| `nodes.js`, `nodes.css` | Node editor (React Flow), synced with the canvas |
| `gen-params.js` | Model-aware generation controls shared by the prompt bar and nodes |
| `project-data.js`, `prefs-sync.js` | Per-project data (`chats.json`, `runs.json`, `graph.json`) and preference sync |
| `image-editor.js` | Blank image / sketch editor |
| `vendor/` | Bundled third-party libraries (see `THIRD_PARTY_NOTICES.md`) |

Tests live in `../tests` and run with `python -m unittest discover -s tests` from the repository root.

Front-end files are cache-busted through the `?v=` query in `index.html`. Bump it when you change a script or stylesheet.
