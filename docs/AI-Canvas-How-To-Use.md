# AI Canvas: how to use every feature

A step-by-step walkthrough. Each section says what the feature is for, how to use it, and what you should see. For the full reference and every shortcut, see `docs/USER_GUIDE.md`, and press `?` inside the app.

On Mac, use `Cmd` wherever this guide says `Ctrl`.

---

## 0. The big picture (read this first)

AI Canvas has **four areas**:

| Area | Where | What it is for |
| --- | --- | --- |
| **Canvas** | main screen | Collect and mark up references (images, video, frames). |
| **Prompt bar** | bottom of the canvas | Pick a model and generate. |
| **Chat panel** | side panel, `Ctrl+\` | Ask an AI (Claude, Codex, Gemini...) to write the prompt for you. |
| **Nodes** | toggle from Canvas | The same project as a flow chart you can re-run. |

**The simple loop:** put references on the canvas, mark what matters, ask the chat to write a prompt, press **Use**, press **Generate**, and results land back on the canvas.

**Nothing to connect yet?** Start in **Demo mode** to look around with no keys: `python start.py --mock-ai`. Generations return placeholders and nothing goes online.

---

## 1. Start the app

1. Windows: double-click **Start AI Canvas.cmd** (leave the black window open).
2. Open **http://127.0.0.1:4173/** if the browser doesn't open on its own.
3. To stop: press `Ctrl+C` in the black window.

You'll land in your last project, or a new **Untitled project**.

---

## 2. Connect your AI (do this once)

You connect two different kinds of things. **Most people only need A.**

### A. Prompt writer: the AI that writes your prompts

**Option 1: use Claude Code, Codex or Gemini already installed on your computer (no API bill)**
1. Press `Ctrl+,` to open **Settings**.
2. Open **Local AI apps**.
3. Pick the tool you already use (Claude Code, Codex or Gemini). AI Canvas uses the command-line tool on your computer, on your existing plan.
4. Go to **Prompt writer** and choose it as your writer.

> The tool has to be installed and signed in on your computer first. AI Canvas never sees your Claude login.

**Option 2: use an API key**
1. `Ctrl+,` then **AI connections**.
2. Paste a key. AI Canvas works out which service it belongs to.
3. Go to **Prompt writer** and choose the service and model.

### B. Generators: what makes the images and video

**Option 1: paste an API key (simplest)**
1. `Ctrl+,` then **AI connections**, then paste a key.
2. The models for that service now appear in the prompt bar.
3. Supported: VidLab (one key for many image and video models), Google Gemini, OpenAI, Replicate, Hugging Face, Recraft, fal.ai, Anthropic, OpenRouter, Groq, xAI, Mistral, and a custom OpenAI-compatible endpoint.

**Option 2: connect a platform that offers MCP (Higgsfield, OpenArt, etc.)**
1. `Ctrl+,` then **MCP connections**.
2. Add the server:
   - **Remote server:** enter its HTTPS address. If it needs a sign-in, a browser sign-in (OAuth) opens, or you paste a token.
   - **Local server:** enter the command that starts it on your computer.
3. AI Canvas detects the server's image, video and 3D tools and lists them as models in the prompt bar. Long jobs are tracked until the result lands on your canvas.

> The exact button labels may differ slightly between versions. The place to look is always **Settings, then MCP connections**. Each platform publishes its own MCP address and sign-in steps on its website.

**Option 3: your own GPU with ComfyUI (free)**
1. Install ComfyUI first. AI Canvas does not install it for you.
2. `Ctrl+,` then **Local ComfyUI & Workflows**.
3. If found, press **Use it**. Otherwise choose the folder that contains `main.py`.
4. Add the **starter workflows** (AI Canvas reads your installed models and sets them up). You can also import any workflow saved in ComfyUI's **API format**.
5. Pick a ComfyUI workflow as the model. The cost shows **Local · free**.

### Check it worked
The status pill in the top bar stops saying **Demo mode**, and the model picker in the prompt bar lists your models.

---

## 3. Get references onto the canvas

| You want... | Do this |
| --- | --- |
| A video or image from a website | **Paste the link** with `Ctrl+V`. YouTube, Instagram, TikTok, X, Pinterest, Vimeo and 1,000+ more. It downloads in the background. |
| An image from your clipboard | `Ctrl+V` |
| Files from your computer | Drag them in, or press `I` |
| Something from an earlier project | Double-click empty canvas to open the **Library** |

Notes:
- Downloads cover public pages only. They never use your browser cookies, and they don't bypass logins or DRM. If a video is private, download it in your browser and drop the file in.
- If a download fails, the app shows a plain-language reason. For FFmpeg problems, use the **setup checklist** in the app.
- Everything is saved in the project's `assets/` folder.

**Move around:** wheel to zoom, `Space` + drag to pan, `0` to fit everything.

---

## 4. Say exactly what you mean (annotations)

This is the feature that makes prompts precise.

1. Press `R` (Mark a region).
2. Drag a box over part of an image or video frame.
3. Type a short note, for example `this jacket, no logo`, and press Enter.
4. Press `V` to go back to select and move.

What happens: each region becomes its own named crop (A, B, C...) and is sent to the AI with your note. Words like "no", "without" and "remove" become things the model should avoid. You can also add a note to a whole image or video.

To edit a note, double-click the region.

---

## 5. Pull frames from a video

1. Double-click the video.
2. Scrub, or step with the arrow keys (`Shift` + arrow = 10 frames).
3. Set trim points with `I` and `O`.
4. Extract the current frame. It lands on the canvas as a full-quality image.
5. You can also grab the first or last frame, or 4, 8 or 12 evenly spaced frames in one go.

---

## 6. Edit images and videos

**Images** (Image Studio): select an image, open the edit wheel (double-click it), then crop (1:1, 16:9, 9:16, 4:3, 4:5, 3:2 or free), rotate, flip, and draw (brush, highlighter, arrows, shapes, text). Press `N` for a blank drawing canvas. You can save as a new image, replace the original, or download a PNG.

**Videos** (Video Studio): trim, crop, rotate, resize (original, 1080p, 720p, 480p or custom), change frame rate, change speed (0.5x to 2x, audio follows), or mute. It renders to a web-ready MP4. Save as a new clip or replace the original.

---

## 7. Make reference maps (depth, pose, outline)

1. Select an image, then double-click it to open the quick wheel.
2. Pick a map: **Canny** works straight away.
3. **Depth, Human pose, Outline, Soft edge, Normal and Scribble** need the optional install, which is a large download:
   `python setup.py --maps`
4. **Animal pose** and custom maps run through ComfyUI.
5. The map appears on the canvas as a normal image.

---

## 8. Let the AI write the prompt (Chat)

1. Press `Ctrl+\` to open the side panel and choose **Chat**.
2. Drag your references and annotated images into the chat. They're named `@image1`, `@video1` and so on.
3. Describe what you want.
4. The writer replies with a prompt card that cites your references by name.
5. Press **Use**:
   - On the **Canvas**, it fills the prompt bar and attaches exactly the references the prompt cites. Check the model and cost, then press **Generate**. Undo is available.
   - In **Nodes**, it creates the prompt and reference nodes and wires them into a generator.

**Skills:** the **Skills** tab holds rules you pin, such as your brand style or camera language. Every prompt then follows them. Chats are saved per project.

---

## 9. Generate

1. At the bottom, choose **Image**, **Video** or **3D** (keys `1`, `2`, `3`).
2. Pick a **model**. **Auto** picks a suitable connected one.
3. Open the settings popover. Only options the model supports are shown, such as aspect ratio, resolution, duration, sound, number of results, seed and negative prompt.
4. **Video modes** (when supported): **first frame**, **first + last frame**, or **references**. Give reference chips a role: Start, End or Ref.
5. Check the **price estimate** next to Generate (shown for models with known prices). Local ComfyUI shows "Local · free".
6. Press Enter or **Generate**.

After generating:
- Select a result and type a change to refine it. Follow-ups stay in a thread.
- **Stop** ends a run. A local ComfyUI run is truly interrupted. A hosted job can't be cancelled once the provider started it: Stop ends your wait, and you may still be billed.
- Closing the tab doesn't lose results. Open the **History** panel to re-run, copy a prompt, or open a run in Nodes.

---

## 10. Nodes: turn it into a repeatable pipeline

1. Switch from Canvas to **Nodes**. Every canvas image and video is already a node.
2. Press `Tab` to add nodes (Prompt, Writer, Image generator, Video generator...). A blank graph offers three templates: **Text to image**, **References to writer to image**, and **Image to video**.
3. Drag from a port to connect. You can drop a wire anywhere on a node.
4. Type the prompt and choose the model inside the generator node.
5. Select what you want and press **Run** (`Ctrl+Enter`).
6. Change an input and run again to repeat the whole flow.

Undo and redo work with `Ctrl+Z` and `Ctrl+Y`. Deleting a media node removes it from the graph only. It stays on the canvas.

---

## 11. Export a hand-off package

1. Press `Ctrl+K` and run **Export package** (also in the prompt panel).
2. It writes a timestamped folder under the project's `exports/` containing:
   - `prompt.md`, the final prompt,
   - `manifest.json`,
   - the named reference crops (for example `R01A.png`).
3. In **Settings, then Export settings**, choose whether it also copies the prompt and opens the folder.

---

## 12. Let Claude drive AI Canvas (MCP the other way round)

Claude Code or Claude Desktop can read your canvas, see your images, write the prompt, and start generation.

1. Open **Settings**. It shows the exact command for your install.
2. Copy it and run it once in a terminal. It looks like:
   ```
   claude mcp add ai-canvas -- <path>\.venv\Scripts\python.exe <path>\prototype\mcp_server.py --port 4173
   ```
3. Keep AI Canvas running. Ask Claude things like "look at my canvas and write a prompt for a video version of the selected image".
4. The app tells you when an agent connects or writes a prompt.

---

## 13. Projects, saving and updating

- **Projects** are plain folders in `Documents\AI Canvas Projects`. To back one up, copy the folder. `Alt+N` makes a new one. The **+** menu reopens projects.
- Everything autosaves. **Save as template** reuses a canvas, with region notes.
- **Storage:** duplicate files are stored once. **Optimize storage** and a 30-day trash are in Settings.
- **Update the app:** use the in-app **Update** button, then restart. Your projects and settings aren't touched.

---

## 14. Quick fixes

| Problem | Fix |
| --- | --- |
| Pinterest, Instagram or other link won't download | Update to the latest version, restart, and try again. If it says the site only shares with signed-in viewers, download in your browser and drop the file in. |
| "Port 4173 is in use" | Another copy is running. Close it, or start with `--port 4174`. |
| No models in the prompt bar | Connect a key or MCP server in `Ctrl+,`, or use `--mock-ai` for Demo mode. |
| Video download or edit asks for FFmpeg | Use the setup checklist in the app. |
| Update button says "Local code edits detected" | You changed a tracked file in the app folder. Undo the change, then update again. |
| SSL or certificate error behind the office network | Update to the latest version (v1.1.2 or later). |

---

## Cheat sheet

`Ctrl+K` command palette · `?` all shortcuts · `Ctrl+V` paste link or image · `R` mark region · `V` select · `Ctrl+\` chat panel · `1/2/3` image/video/3D · `Enter` generate · `Ctrl+Enter` run (in Nodes) · `Ctrl+,` settings · `0` fit view
