# AI Canvas user guide

AI Canvas is a local workspace for making images and video. Everything runs from a Python server on your own computer and opens in your browser. This guide covers each part of the app. Press `?` in the app at any time for the live shortcut list, and `Ctrl+K` for the command palette, which can reach almost any action by name.

On macOS use `Cmd` where this guide says `Ctrl`.

## Contents

1. [Getting started](#getting-started)
2. [Canvas](#canvas)
3. [Prompt bar](#prompt-bar)
4. [Chat](#chat)
5. [Nodes](#nodes)
6. [Local GPU (ComfyUI)](#local-gpu-comfyui)
7. [Projects](#projects)
8. [Keyboard shortcuts](#keyboard-shortcuts)
9. [Settings and providers](#settings-and-providers)
10. [Use AI Canvas from Claude (MCP)](#use-ai-canvas-from-claude-mcp)

## Getting started

Install and launch with the steps in the [README](../README.md#quick-start). The app opens at `http://127.0.0.1:4173/` and loads your most recently used project, or creates an `Untitled project` if you have none.

You can try everything without a key. Start with `python start.py --mock-ai` and the status pill shows **Demo mode**; generations return placeholder results and make no network calls.

To make real images and video, connect a provider (see [Settings and providers](#settings-and-providers)). A single VidLab key unlocks the main image and video models plus prompt writing; individual provider keys work too.

The basic loop:

1. Put references on the canvas (optional).
2. Describe what you want in the prompt bar, pick a model, press Enter.
3. Results land on the canvas next to their references. Select one to refine it, animate it, or send it to Nodes.

## Canvas

The canvas is infinite. Zoom with the wheel, pan with `Space`+drag (or the Hand tool, `H`), and press `0` to fit everything in view.

**Import.** Paste an image, video or direct media link with `Ctrl+V`; drag files in from your file manager; or press `I` to pick files. Pasted public video-page links are downloaded in the background by `yt-dlp` (it never uses your browser cookies and does not bypass logins or DRM). New media is saved into the project's `assets/` folder.

**Select.** Click to select, `Shift`/`Ctrl`-click to add, or drag a box on empty space. `Ctrl+D` duplicates, `Del` removes the selection from the canvas (undoable). Deleting from the canvas keeps the saved file; use **Free up space** in the library to remove unused files, after a confirmation.

**Library.** Double-click empty canvas to open the thumbnail library: shared templates first, then project assets. You can import files or open a device folder from there.

**Groups.** Select several items and press `Ctrl+G` to group them with their annotations. Drag the group label to move them together. `Shift+A` focuses the prompt on the current selection.

**Annotate (mark regions).** Press `R`, then drag a rectangle on an image and type a note such as "jacket without logo", then Enter. Switch back with `V` to move or resize regions. Double-click a region (or press Enter on it) to edit its note. A marked region is sent as a crop together with its note when you use the image as a reference.

**Video frames.** Double-click a video to open the frame picker: scrub, step with the arrow keys (`Shift` steps 10), set in/out with `I`/`O`, and extract a frame as a new image on the canvas. Full-resolution frames are kept.

**Maps.** Select an image and generate reference maps: Canny works out of the box; Depth, Human pose, Outline, Soft edge, Normal and Scribble need the optional map install (`python setup.py --maps`); Animal pose and custom preprocessors use a local ComfyUI workflow. Double-click an image to open the quick map and edit wheel. Maps appear as normal images on the canvas and are saved in the project.

**Image Studio.** Press `N` for a blank drawing, or choose edit from the wheel for the selected image.

## Prompt bar

The bar at the bottom of the canvas is where you generate.

**Kind.** Choose Image, Video or 3D (`1`, `2`, `3`). 3D needs a service that supports it (for example Replicate or fal.ai).

**Model.** Open the model picker to choose. The list comes from the services you have connected. **Auto** picks a suitable connected model.

**Settings.** The settings popover shows only what the selected model supports, for example aspect ratio, resolution, duration, sound on/off, number of results, seed, and a negative prompt. For video, a **mode** is offered when supported: **first frame**, **first + last frame**, or **references**.

**References and roles.** Selected canvas items become reference chips in the bar. They are ordinary chips: you can remove one (Backspace in an empty bar removes the last, `Ctrl+Z` brings it back). For video, chips get a role of **Start**, **End** or **Ref**, offered only when the model supports it. Marked regions are sent as their crops with their notes. Reference these in text as `@image1`, `@video1` and so on.

**Cost, quote and cap.** For models with known prices, the bar shows an estimate next to Generate, for example "about $0.24", updated as you change duration, resolution or count. Local ComfyUI shows "Local · free". When a run is submitted the app sets a safety cap on the spend (the provider's own reserve, otherwise the quote plus a small margin) so a small price movement does not fail the job. The quote is an estimate; check your provider's billing for the real figure.

**Generate and Stop.** Press Enter or **Generate** (`Ctrl+Enter` works everywhere). While a run is active the button becomes **Stop**. Stopping a local ComfyUI run truly interrupts it. Hosted jobs cannot be cancelled once the provider has started them: Stop ends your wait, but the provider may still finish and charge for the job.

**Follow-ups and threads.** Each result remembers the prompt, model and settings that made it. Select a result and type a change to keep refining it; follow-ups stay in a thread. Select several results to choose which to continue from.

**Get prompt.** Use the writer button to have your prompt writer draft a prompt from the current references and text.

**Refresh-safe history.** Every run is recorded in the project as it happens. If you refresh or close the tab mid-run, finished results are placed on the canvas when you reopen and running ones show a pending card. The **History** panel lists past runs with thumbnail, model, prompt and settings, and offers Re-run, Open in Nodes and Copy prompt.

## Chat

Open the side panel with `Ctrl+\` and choose **Chat**.

**Writers.** Chat talks to a prompt writer you choose in Settings: Claude, Gemini, OpenAI and other connected services (VidLab, Anthropic, OpenRouter, Groq, xAI, Mistral, a custom OpenAI-compatible endpoint, or a local AI app such as Claude Code). Models are listed live from the services you connect.

**Threads.** Conversations are saved per project in `chats.json`. Use the threads button to browse, search, rename and switch, and **+ New thread** to start another.

**References.** Drag canvas items into the chat to give the writer something to look at. They are addressed as `@image1`, `@video1`, and so on. Marked regions come with their notes.

**Skills.** The **Skills** tab holds prompt-writing rules (from AI Canvas and, if you link them, local tools). Pinned skills guide every prompt.

**Use.** When the writer returns a prompt, its card offers **Use** and **Copy**. Replies never overwrite your prompt bar by themselves.

- On the Canvas, **Use** switches the bar to the prompt's kind, replaces the bar text with the prompt, and replaces the bar's references with exactly the ones the prompt cites. The button becomes "In prompt bar" and, if it replaced text, offers a short Undo. Then press Generate in the bar, where the model and cost are visible.
- In Nodes, **Use** creates (or updates) a Prompt node, brings in a media node for each cited reference, and wires them into the selected generator of that kind, or a new one. It is one undo step. The card shows "In graph".

**Edit and export.** Edit a prompt in the card or the bar before using it. Prompts and package contents can be exported with **Export package** (see [Projects](#projects)).

## Nodes

Switch from Canvas to Nodes to see the same project as a graph. Every canvas image and video is a media node, kept in sync. Generated results appear to the right of the generator that made them, joined by a dashed lineage line.

**Add.** Press `Tab` (or use the add button) to add a node: Prompt, Writer, Image generator, Video generator, media and more. Empty graphs offer three templates: **Text to image**, **References to writer to image**, and **Image to video**.

**Connect.** Drag from a port to another node. You can drop a wire anywhere on a node and it connects to the matching port. Port shapes show the type: text, image, video, audio.

**In-node controls.** A generator is self-contained: it has its own prompt box, a model picker, setting chips (aspect, resolution, duration, sound, count), a reference strip (connected media, or drop images onto the node), its Run button, and its output with back/forward history. A connected Prompt or Writer node feeds the prompt instead ("From Prompt node"). If a model takes fewer references than you connected, the node says so ("Using 4 of 6 references").

**Run what you mean.** The toolbar shows **Run - N** for the selected runnable nodes and their inputs; it is disabled with nothing selected. `Ctrl+Enter` runs the selection. **Run all** is in the overflow menu.

**Undo.** `Ctrl+Z` / `Ctrl+Y` undo and redo graph edits. Deleting a media node only removes it from the graph; it stays on the canvas.

**Chat in Nodes.** The side panel is the same chat. In Nodes it uses the selected nodes as references and **Use** writes into the selected generator (see above).

**Selection and navigation.** Drag on empty space to box-select; `Shift`/`Ctrl`-click adds; `Space`/middle/right-drag pans; the wheel zooms at the cursor; `Esc` deselects; `F` fits; nodes resize from the corner.

## Local GPU (ComfyUI)

AI Canvas can use a ComfyUI you already have, to generate on your own GPU and to run local map workflows. AI Canvas does not install ComfyUI for you: install it from [ComfyUI's own repository](https://github.com/comfyanonymous/ComfyUI) first, with the models you want.

1. Open **Settings**, then **Local ComfyUI & Workflows**.
2. If AI Canvas finds ComfyUI on your computer, press **Use it**. Otherwise choose your ComfyUI folder (the one containing `main.py`).
3. Add the **starter workflows**. AI Canvas reads your installed models and sets up text-to-image and video starters. You can also import any workflow exported from ComfyUI in **API format**.
4. Pick a ComfyUI workflow as the model for an image or video run. It starts in the background when you generate and shows **Local · free** as the cost.

While ComfyUI runs, a **Local GPU** chip appears. Its menu has **Free VRAM** and, if AI Canvas started ComfyUI, **Stop ComfyUI**. If you started ComfyUI yourself, the chip says so and only offers Free VRAM. **Stop** on a running local generation interrupts it.

Custom map models and Animal pose use a ComfyUI workflow with a `LoadImage` input and a `SaveImage` or `PreviewImage` output, saved to the project.

## Projects

A project is a folder. The top-left tab strip shows open projects.

- **New project.** `Alt+N`, or the **+** button.
- **Open existing.** The **+** menu lists projects already on disk so you can reopen them. Closing a tab keeps its folder.
- **Rename.** Rename the tab inline.
- **On disk.** `project.json`, `assets/`, `exports/`, and `chats.json`, `runs.json`, `graph.json`. Older projects may also have `media/`, which stays readable. See [STORAGE.md](STORAGE.md). Copy the whole folder to back up or move a project.
- **Open folder.** Use the Folder action (Settings storage list, or command palette "Open current project folder") to reveal it.
- **Export package.** Run **Export package** from the command palette or the prompt panel. It writes `prompt.md`, `manifest.json` and compact crops (for example `R01A.png`) into a timestamped folder under the project's `exports/`. In Settings you choose whether export also copies the prompt and opens the folder.
- **Autosave.** Changes are saved to the project as you work; a browser-local copy is kept for recovery.

## Keyboard shortcuts

Use `Cmd` instead of `Ctrl` on macOS. Shortcuts that act on a single letter do nothing while you are typing in a field.

| Keys | Action |
| --- | --- |
| `Ctrl+K` | Command palette (search and actions) |
| `?` | Show shortcuts |
| `/` | Jump to the prompt bar |
| `Enter` / `Shift+Enter` | Generate (in the bar) / new line |
| `Ctrl+Enter` | Generate; in Nodes, run the selection |
| `1` `2` `3` | Image, Video, 3D |
| `V` / `R` / `H` | Select / Mark a region / Pan |
| `Space`+drag | Pan |
| `0` | Fit everything in view |
| `I` | Add media from this device |
| `N` | Draw a blank image |
| `F` | Filter (Canvas); fit view (Nodes) |
| `Ctrl+V` | Paste image, video or link |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo |
| `Ctrl+D` | Duplicate |
| `Ctrl+G` | Group selection |
| `Shift+A` | Focus on selection |
| `Ctrl+[` / `Ctrl+]` | Send backward / bring forward |
| Arrow keys | Nudge the selection |
| `Del` / `Backspace` | Delete the selection |
| `Ctrl+\` | Toggle the side panel |
| `Ctrl+,` | Settings |
| `Alt+N` | New project |
| `Esc` | Close a popover or sheet, deselect, cancel marking |
| Nodes: `Tab` | Add a node |
| Nodes: `Ctrl+A` / `Ctrl+C` / `Ctrl+V` | Select all / copy / paste |
| Video frame picker: arrows, `I`, `O`, `+`/`-`, `F` | Step, set in/out, zoom, fit |

Double-click: empty canvas opens the library; an image opens the map and edit wheel; a video opens the frame picker; a 3D result opens the viewer.

## Settings and providers

Open Settings with `Ctrl+,` or the status pill.

- **Overview.** Status tiles for the prompt writer, image and video defaults, local GPU and connected services.
- **AI connections.** Paste a key and AI Canvas detects the service. VidLab (one key for many models), Gemini, OpenAI, Anthropic, OpenRouter, Groq, xAI, Mistral, Replicate, Hugging Face, Recraft, fal.ai, and a Custom OpenAI-compatible endpoint (HTTPS, or local HTTP). Remove a key from the same screen.
- **Local AI apps.** Use a locally installed Claude Code, Codex or Gemini command-line tool as a prompt writer on your own plan.
- **Prompt writer.** Choose the writer and its model.
- **Local ComfyUI & Workflows.** See [Local GPU](#local-gpu-comfyui).
- **MCP connections.** Add Model Context Protocol servers (with sign-in where a server needs it).
- **Storage.** See projects on disk and free up space.
- **Export settings.** Whether export copies the prompt and opens the folder.

Keys are stored in your operating system's credential store. They are not written into projects or exports. See [SECURITY.md](SECURITY.md) for what is sent where.

Providers differ in what they accept. Some models need accepting terms on the provider's site, and each provider sets its own pricing and limits.

## Use AI Canvas from Claude (MCP)

AI Canvas includes an MCP server so Claude Desktop or Claude Code can work on the open canvas: read references, write the prompt, and generate or place media. **Settings** shows the exact command to copy for your install; it looks like:

```sh
claude mcp add ai-canvas -- <path-to>/.venv/bin/python <path-to>/prototype/mcp_server.py --port 4173
```

(On Windows the interpreter is `<path-to>\.venv\Scripts\python.exe`.) Claude runs in Anthropic's app on your own plan; AI Canvas never sees your Claude login.
