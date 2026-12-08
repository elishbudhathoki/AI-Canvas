# Changelog

All notable changes to AI Canvas. Versions follow [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-09

The first stable release. It is a large step up from `v0.1.0-beta.1`: a redesigned monochrome interface, generation from the canvas, chat, and a node editor.

### Added

- Studio prompt bar with Image, Video and 3D kinds, a model picker, and model-aware settings (aspect, resolution, duration, sound, count, seed, video modes first frame / first + last / references) from one shared module.
- Video reference roles (Start / End / Ref) on selected references, offered only when the model supports them.
- Live price quotes (VidLab) next to Generate, with a safety cap on spend.
- Generation providers: VidLab hub (one key for image, video and Claude prompt writing), Gemini, OpenAI, Replicate, Hugging Face, Recraft, fal.ai, a custom OpenAI-compatible endpoint, local ComfyUI, and MCP servers. Live model lists from every connected service.
- Chat side panel with a prompt writer (Claude, Gemini, OpenAI, Anthropic, OpenRouter, Groq, xAI, Mistral, local AI apps), threads saved per project with search, `@image` / `@video` handles, and drag-to-reference.
- Chat **Use** handoff: sends a prompt and the references it cites to the prompt bar or the node graph, with undo.
- Skills library for prompt-writing rules.
- Node editor on React Flow: canvas media appear as nodes in sync with the canvas, self-contained generator nodes (prompt, model, setting chips, reference strip, output history), lineage edges, Run what is selected, minimap, copy/paste, undo/redo, and starter templates.
- Local ComfyUI as a first-class provider: detect or link an install, starter workflows, 1-click tool workflows, background start, **Local GPU** chip with Free VRAM and Stop ComfyUI.
- **Stop** for running generations; local ComfyUI runs are interrupted.
- Refresh-safe run ledger (`runs.json`) and a **History** panel with Re-run, Open in Nodes and Copy prompt.
- Project-owned `chats.json`, `runs.json` and `graph.json`.
- Command palette (`Ctrl+K`), shortcuts sheet (`?`), and the `+` project menu that opens existing projects.
- Claude MCP server so Claude Desktop or Claude Code can work on the open canvas.
- Demo mode (`--mock-ai`) that works with no keys.
- One-step installers: `install.ps1` (Windows), `install.sh` (macOS/Linux), and `Start AI Canvas.cmd` / `start.sh`.
- User guide and security notes in `docs/`.

### Changed

- New monochrome interface with a single brand mark and no gradients; copy reduced to short labels and tooltips.
- Canvas and Nodes are one project seen two ways, not two documents.
- Node editor v3: no inspector panel; everything is inside the node; canvas-like selection and navigation; wires can be dropped anywhere on a node.
- Chat prompt cards offer **Use** and **Copy** instead of generating on their own; replies no longer auto-fill the prompt bar, and no card is shown when the writer only echoes the bar or returns a fragment.
- References show as one chip each with undo, and removing them is silent.
- Project tabs, the bottom-left status and prompt-bar controls simplified.
- README rewritten; `Start AI Canvas.cmd` supersedes the legacy restart shortcut.

### Fixed

- Work no longer disappears on refresh: finished runs are placed on the canvas and running ones show a pending card.
- Dragging nodes and images in the node editor is reliable.
- Stop now works for local generations.
- Group drag and resize on the canvas.
- Aspect ratio keeps the pixel budget for local ComfyUI workflows, and starter workflows are validated.
- Thumbnails in Nodes and canvas use small proxies rather than full-resolution media.

### Security

- Local server binds to loopback only and checks `Host` and `Origin` on requests.
- API keys live in the OS credential store; plaintext keys found in settings are migrated out of the file.
- Custom API endpoints require HTTPS unless they run on this device.
- A dedicated security review of the server and client precedes this release; see [docs/SECURITY.md](docs/SECURITY.md).

### Upgrading from 0.1.0-beta.1

- Run `git pull` then `python setup.py` (or the installer) to refresh dependencies.
- Existing projects open as before. Per-project `chats.json`, `runs.json` and `graph.json` are created as you use the new features. Back up project folders first as a precaution.
- Default port, data locations and the `start.py` flags are unchanged.

## [0.1.0-beta.1]

Initial public beta: local canvas, annotations, video frames, reference maps, prompt drafting with OpenAI or Gemini, and export packages.
