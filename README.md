# AI Canvas

**Your whole AI image and video workflow in one window.** Grab video references from 1,000+ sites, pull exact frames, write prompts with the AI you already pay for, generate on any model or your own GPU, and keep every result. No more juggling a video downloader, a frame grabber, a chat window, five provider dashboards and a folder of loose files.

## Highlights

- **Save any image or video in seconds.** Paste a link from YouTube, Instagram, TikTok, X, Vimeo or 1,000+ other sites, or paste an image straight from your clipboard. It lands on your canvas, ready to use.
- **Annotate with a few words, and the AI understands.** Draw a box on an image or a video frame and write a short note like "this jacket, no logo". The AI gets the exact crop with your note and returns a detailed, ready-to-use prompt.
- **Edit images and videos in the same place.** Crop, rotate, draw and add text on images. Trim, crop, resize, speed up, slow down or mute videos. Grab any frame as a full-quality image.
- **Use the LLMs you already pay for.** Connect Claude Code, Codex or Gemini to write and enhance prompts right inside the canvas, on your existing plan, with no extra API bill.
- **Use the generators you already pay for.** Connect them by API key or MCP, including Higgsfield, OpenArt, VidLab, Google Gemini, OpenAI, Replicate and fal.ai. Every model works from one prompt bar.
- **Run your ComfyUI workflows in the same app.** Bring your own workflows or use the ready-made starters, and generate on your own GPU for free.
- **Let AI agents do the work.** Claude and other agents can read your canvas, write the prompt and start the generation through the built-in MCP server.
- **Turn it into a pipeline.** Switch to the node view to chain references, prompts and generators, then rerun the whole flow with one click.
- **Private and free.** Everything runs on your computer, your keys stay in your system's password store, and the code is open source.

## Quick start

Requires Python **3.11-3.13** (3.12 recommended), Git and a modern browser. Get Python from [python.org](https://www.python.org/downloads/) if you do not have it; on Windows tick **Add python.exe to PATH**.

**Windows (PowerShell)**

```powershell
git -c http.sslBackend=schannel clone https://github.com/elishbudhathoki/AI-Canvas.git
cd AI-Canvas
powershell -ExecutionPolicy Bypass -File install.ps1
```

Then double-click **Start AI Canvas.cmd**.

**macOS / Linux**

```sh
git clone https://github.com/elishbudhathoki/AI-Canvas.git
cd AI-Canvas
bash install.sh && ./start.sh
```

The app opens at <http://127.0.0.1:4173/>. Leave the terminal open; press Ctrl+C to stop. Use `./start.sh --port 4174` (or `start.py --port`) if the port is taken.

Prefer to do it by hand? `python setup.py` then `python start.py` does the same thing as the helpers (use `py -3` on Windows or `python3` on macOS/Linux if `python` is missing). Setup creates a private `.venv` in the checkout. Add `--maps` to `setup.py` (or `-Maps` / `--maps` to the installers) for learned Depth, Pose, Outline, Soft edge, Normal and Scribble maps; that installs PyTorch and is a large download. Canny needs nothing extra.

No key yet? Run `python start.py --mock-ai` to try everything in Demo mode.



## Detailed features

### Grab references from anywhere
- Paste a link from YouTube, Instagram, TikTok, X, Vimeo or 1,000+ other sites supported by yt-dlp. The video downloads in the background, is converted for smooth playback if needed, and lands on your canvas.
- Paste images straight from the clipboard or a direct link, drag files in, or browse folders on this device.
- Everything is saved into the project, so nothing gets lost in Downloads.

### Point at exactly what you mean
- **Region notes:** press `R`, drag a box on any image, and type what matters there, such as "this jacket, without the logo". Each region gets its own letter (A, B, C…).
- AI Canvas reads "without / no / remove" in your notes and turns them into things the model should avoid.
- Every region becomes a full-resolution named crop (for example `R01A.png`) that the prompt writer must reference by name, so details never get dropped.
- Note a whole image or a whole video too, and limit a generation to just the references you select.

### Image Studio: quick edits and mark-ups
- **Draw and annotate:** brush, highlighter, eraser, arrow callouts, lines, rectangles, ellipses and text with an optional badge background. Pick from swatches or any colour, and set stroke, opacity and fill.
- **Adjust:** crop with presets (1:1, 16:9, 9:16, 4:3, 4:5, 3:2 or free), rotate 90° either way, and flip horizontally or vertically.
- **Sketch from scratch:** open a blank canvas in common sizes or a custom size, on a dark, white, light, transparent or custom background.
- Every mark stays editable until you save. 30 steps of undo, and zoom from 20% to 400%.
- Save as a new image beside the original, replace the original, or download a PNG.

### Video Studio: trim, reframe, retime
- Frame-accurate scrubbing on a fast preview, frame stepping with the arrow keys, and in/out trim points with loop playback.
- **Edit:** trim, crop (free or by aspect), rotate, resize (original, 1080p, 720p, 480p or custom), change frame rate (24, 30, 60 or custom), change speed from 0.5× to 2× with matching audio, or mute.
- Renders with FFmpeg to a web-ready MP4. Save as a new clip or replace the original.
- **Frames:** grab the current, first or last frame as a full-resolution image, or pull 4, 8 or 12 evenly spaced frames in one go. One click grabs a frame and starts a region note on it.

### Reference maps in one click
- Canny is built in. Depth, Human pose, Outline, Soft edge, Normal and Scribble come with the optional maps install, and Animal pose or any custom preprocessor runs through ComfyUI.
- Open them from a quick radial menu on any image. Maps land on the canvas as normal images.

### Prompt writing with your own AI tools
- **Local AI apps:** connect the Claude Code, Codex or Gemini command-line tool already on your computer, and prompts are written on your existing plan.
- Or add an API key for Claude, Gemini, OpenAI and others.
- Drag references into the chat. The writer sees your images, region crops and notes, and gets a frame sheet for each video, then writes for the exact model you picked.
- **Use** sends the prompt *and* the references it cites to the prompt bar or the node graph in one click, and you can undo it.
- **Skills:** pin prompt-writing rules (style, brand, camera language) so every prompt follows them. Chat threads are saved per project.

### MCP in both directions
- **Let agents drive AI Canvas.** A built-in MCP server lets Claude Code, Claude Desktop or any MCP client read your canvas and references, see the actual images, write the prompt, list models, add files and generate with your keys. Settings shows the setup command, and the app tells you when an agent connects or writes a prompt.
- **Bring any MCP generator.** Use creative platforms that offer an MCP server, such as **Higgsfield** or **OpenArt**, right inside AI Canvas. Connect remote servers (HTTPS, with OAuth sign-in or a token) or local ones (a command on your machine). Their image, video and 3D tools are detected automatically and show up as models in the prompt bar, with the same settings, references and run history as every other model. Long jobs are tracked until the result lands on your canvas.

### Generate on any model from one prompt bar
- Image, video and 3D modes (`1`, `2`, `3`) across VidLab, Google Gemini, OpenAI, Replicate, Hugging Face, Recraft, fal.ai, custom endpoints and MCP servers.
- The bar shows only what the chosen model supports: aspect ratio, resolution, duration, sound, number of results, seed and negative prompt.
- Video modes when supported: **first frame**, **first + last frame**, or **references**.
- See the estimated price before you run (VidLab models), with a spending safety cap.
- Stop a generation at any time. 3D results open in a built-in viewer.

### Your own GPU with ComfyUI
- Link a ComfyUI you already have. AI Canvas finds it, starts it, reads your installed models and sets up text-to-image and video starter workflows.
- Import any workflow exported in API format, or run a workflow as a tool on the selected image.
- Stop really interrupts the job on your GPU.

### A node editor for real workflows
- Every canvas item is also a node. Chain references, prompts and generators into repeatable pipelines.
- Prompts and settings live inside each node, so the graph stays readable.
- Drop a wire anywhere on a node and it connects to the right input.
- Run just what you select, with full undo. The canvas and the graph stay in sync.

### Fast to drive
- **Command palette** (`Ctrl+K`): search every command, project and ComfyUI workflow, or type "Generate: …" to run straight away.
- Keyboard shortcuts for everything (press `?` to see them). Groups, duplicate, focus on selection and fit to screen.
- Open recent projects straight from the **+** menu.

### Never lose a result, never waste space
- Run history survives a refresh or a closed tab, so finished results always come back.
- Each project is a plain folder with its own chats, runs and node graph. Save canvases as reusable templates, region notes included.
- Smart storage keeps each file only once across projects, with **Optimize storage** and a 30-day trash.
- **Export package:** the prompt, a manifest and named reference crops, ready to hand off.

### Private by design
- The server listens only on your own machine (`127.0.0.1`) and blocks other websites from talking to it.
- API keys are stored in Windows Credential Manager, macOS Keychain or the Linux Secret Service, never in project files or exports.
- Nothing leaves your device except the calls you make to providers you connect.
- **Demo mode** lets you try everything with no keys at all.

## Connect a provider

1. Press `Ctrl+,` (or click the status pill in the top bar) to open **Settings**, then **AI connections**.
2. Paste a key. AI Canvas detects which service it belongs to.
3. Done. Models for that service unlock in the prompt bar and nodes.

- **[VidLab](https://vidlab.ai/api-keys)** is the one-key option for the main image and video models plus Claude for prompt writing.
- Personal keys also work: Gemini, OpenAI, Anthropic, OpenRouter, Groq, xAI, Mistral, Replicate, Hugging Face, Recraft, fal.ai.
- Keys are saved to your **OS keychain** (Windows Credential Manager, macOS Keychain, Linux Secret Service), never to project files or exports. Environment variables such as `GEMINI_API_KEY` work as a fallback.
- Pricing, quotas and limits are set by each provider.

## How to use it

- **[How to use every feature (step by step)](docs/AI-Canvas-How-To-Use.md)**
The full walkthrough is in the [User guide](docs/USER_GUIDE.md). Press `?` in the app for every shortcut.


- **Canvas.** Paste (`Ctrl+V`), drag in files, or press `I`. Press `R` and drag on an image to mark a region with a note. Double-click empty canvas for the library, double-click an image for maps and editing, double-click a video to extract frames.
- **Prompt bar.** Pick Image, Video or 3D, choose a model, set options, and press Enter. Select items first to use them as references (video can take Start / End / Ref roles). The quote beside Generate shows the estimated cost.
- **Chat.** Open the side panel (`Ctrl+\`) to talk to a prompt writer. Drag references in, then press **Use** on a prompt card to send it, with the references it cites, to the prompt bar or the node graph.
- **Nodes.** Switch to Nodes to see canvas media as nodes. Add generators, type prompts inside them, drop a wire anywhere on a node, and press Run for the selection (`Ctrl+Enter`).
- **Local GPU / ComfyUI.** Link your existing ComfyUI folder in Settings, add the starter workflows, and generate on your own GPU. A "Local GPU" chip lets you free VRAM or stop ComfyUI.




## Where your data lives

AI Canvas keeps code and data apart. Updating the checkout never touches your projects.

| Data | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Projects and exports | `~/Documents/AI Canvas Projects` | `~/Documents/AI Canvas Projects` when Documents exists; otherwise app data `projects/` | Same as macOS |
| App preferences | `%LOCALAPPDATA%/AI Canvas/settings.json` | `~/Library/Application Support/AI Canvas/settings.json` | `${XDG_DATA_HOME:-~/.local/share}/ai-canvas/settings.json` |
| API keys | Windows Credential Manager | macOS Keychain | Secret Service compatible desktop keyring |
| Learned model weights | Hugging Face and processor caches for the current user | Same | Same |

- Each project is a folder: `project.json`, `assets/`, `exports/`, plus `chats.json`, `runs.json` and `graph.json`. Back it up by copying the folder.
- The server binds to `127.0.0.1` only and rejects requests from other sites. Do not expose it to a network.
- Choose other locations with `python start.py --projects-dir PATH --settings-file PATH` or the `AI_CANVAS_PROJECTS_DIR` variable. See [storage details](docs/STORAGE.md) and the [security notes](docs/SECURITY.md).
- On Linux, saved keys need an unlocked Secret Service keyring; without one, use an environment variable.

## Troubleshooting

- **Port 4173 is in use.** Another copy is running, or another program has the port. Stop it (Ctrl+C in its window) or start with `--port 4174`.
- **Python not found or wrong version.** You need 3.11, 3.12 or 3.13. Newer or older versions are rejected by setup. On Windows try `py -0` to list installed versions.
- **`powershell` blocks `install.ps1`.** Run it exactly as shown: `powershell -ExecutionPolicy Bypass -File install.ps1`. This only affects that one run.
- **Linux: "keyring" errors or keys not saved.** Install and unlock a Secret Service keyring (GNOME Keyring or KWallet), or export a key variable such as `GEMINI_API_KEY` before starting. On Debian/Ubuntu you may also need `sudo apt install python3.12-venv`.
- **Page loads but providers or projects fail.** Do not use `python -m http.server`; the app needs its own server (`start.py`).
- **A generation cannot be cancelled.** Local ComfyUI runs can be stopped. Hosted provider jobs cannot be cancelled once they start; Stop ends your wait and you may still be billed.

## Documentation

- [User guide](docs/USER_GUIDE.md)
- [Security and privacy](docs/SECURITY.md)
- [Storage and updates](docs/STORAGE.md)
- [Changelog](CHANGELOG.md)
- [Prototype / interface notes](prototype/README.md)

## Updating

Stop the server, then:

```sh
git pull
python setup.py
```

Re-run with `--maps` if you use learned maps. Your projects and settings are outside the checkout and are not removed.

## Acknowledgements

AI Canvas stands on open source: [React Flow / xyflow](https://github.com/xyflow/xyflow), [React](https://github.com/facebook/react), [Fabric.js](https://github.com/fabricjs/fabric.js), [model-viewer](https://github.com/google/model-viewer), [Pillow](https://github.com/python-pillow/Pillow), [NumPy](https://github.com/numpy/numpy), [OpenCV](https://github.com/opencv/opencv), [FFmpeg](https://ffmpeg.org/) via [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg), [yt-dlp](https://github.com/yt-dlp/yt-dlp), [keyring](https://github.com/jaraco/keyring), [huggingface_hub](https://github.com/huggingface/huggingface_hub), and for optional maps [PyTorch](https://github.com/pytorch/pytorch), [Transformers](https://github.com/huggingface/transformers), [controlnet-aux](https://github.com/huggingface/controlnet_aux) and [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2). It also works with [ComfyUI](https://github.com/comfyanonymous/ComfyUI). Thank you to everyone who builds and maintains them. Licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License and third-party notices

Licensed under [Apache-2.0](LICENSE). Third-party libraries and model weights keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). No model weights are included in this repository.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Run the tests with `./.venv/bin/python -m unittest discover -s tests` (on Windows, `.\.venv\Scripts\python.exe`).
