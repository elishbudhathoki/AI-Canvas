# AI Canvas v1.1.0

**What's new in v1.1.0**

- **First-run setup checklist & onboarding guide.** Automatically checks FFmpeg, yt-dlp, optional reference-map models, and prompt writer / generator readiness, with clear install prompts instead of broken runs.
- **SOTA reference map registry with GPU/CPU quality tiers.** Automatically selects the best updated map models for Depth, Pose, Outline, Soft edge, Normal, and Scribble.
- **Local ComfyUI LoRA support & universal MCP / API setup.** Attach local LoRAs to workflows and connect any unlisted API or MCP server by pasting its URL, stdio command, or `mcpServers` JSON snippet.
- **Live schema-driven catalogs, pricing & reference limits.** Fetches available models, credits/prices, and per-model reference constraints dynamically across VidLab, MCP servers, and API providers.
- **Redesigned model picker & visual aspect-ratio grid.** Browse models grouped by brand family with logos and live pricing, and pick aspect ratios or dimensions from proportional frame previews in Settings and the Node inspector.
- **Unlocked MCP upscalers & image/video tools.** Use prompt-less MCP tools like Crisp Upscale, Creative Upscale, Remove Background (preserving alpha transparency), and Vectorize Image (SVG output) from the picker or 1-click **Tools** in the canvas selection bar.
- **Better prompt writing & node pipelines.** Stop in-flight prompt generation anytime, keep your chosen prompt writer, require explicit model selection before generating, auto-build Canvas-to-Node pipelines, and wire multiple selected nodes at once.
- **In-app GitHub updater.** Check for new releases and apply updates directly from inside the app.

---

# AI Canvas v1.0.0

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

See every feature in detail in the [README](README.md#detailed-features).

## Install

Needs Python 3.11-3.13 and Git.

Windows:

```powershell
git clone https://github.com/elishbudhathoki/AI-Canvas.git
cd AI-Canvas
powershell -ExecutionPolicy Bypass -File install.ps1
```

Then double-click `Start AI Canvas.cmd`.

macOS / Linux:

```sh
git clone https://github.com/elishbudhathoki/AI-Canvas.git
cd AI-Canvas
bash install.sh && ./start.sh
```

Open <http://127.0.0.1:4173/>. See the [README](README.md) and [User guide](docs/USER_GUIDE.md).

## Coming from the beta

AI Canvas now lives in this repository. If you used the 0.1.0 beta (Quick-AI-Workflow-Director), clone this repo and run the installer; your projects and saved keys are found automatically because data locations, port and `start.py` flags are unchanged. New per-project files (`chats.json`, `runs.json`, `graph.json`) are created as you use the new features. Back up project folders that matter before upgrading.

## Known limitations

- Hosted generation jobs cannot be cancelled once the provider has started them. Stop ends your wait; you may still be charged. Local ComfyUI runs are truly interrupted.
- Price quotes are estimates and currently come from VidLab's price data; other providers show no quote.
- On Linux, saving API keys needs an unlocked Secret Service keyring (GNOME Keyring or KWallet). Otherwise use an environment variable.
- AI Canvas links to an existing ComfyUI install; it does not install ComfyUI or model weights.
- Learned reference maps need `setup.py --maps` (a large PyTorch download) and download weights on first use.
- Source release, not a packaged installer. Desktop browsers only; mobile is unsupported.
- The local server has no authentication by design. Do not expose it to a network.

## Built on open source

AI Canvas stands on open source: [React Flow / xyflow](https://github.com/xyflow/xyflow), [React](https://github.com/facebook/react), [Fabric.js](https://github.com/fabricjs/fabric.js), [model-viewer](https://github.com/google/model-viewer), [Pillow](https://github.com/python-pillow/Pillow), [NumPy](https://github.com/numpy/numpy), [OpenCV](https://github.com/opencv/opencv), [FFmpeg](https://ffmpeg.org/) via [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg), [yt-dlp](https://github.com/yt-dlp/yt-dlp), [keyring](https://github.com/jaraco/keyring), [huggingface_hub](https://github.com/huggingface/huggingface_hub), and for optional maps [PyTorch](https://github.com/pytorch/pytorch), [Transformers](https://github.com/huggingface/transformers), [controlnet-aux](https://github.com/huggingface/controlnet_aux) and [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2). It also works with [ComfyUI](https://github.com/comfyanonymous/ComfyUI). Thank you to everyone who builds and maintains them. Licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Security

Report vulnerabilities through GitHub private advisories. See [docs/SECURITY.md](docs/SECURITY.md).

Licensed under Apache-2.0. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
