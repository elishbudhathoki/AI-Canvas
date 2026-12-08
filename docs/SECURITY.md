# Security and privacy

AI Canvas is a local desktop application served from a Python process on your own machine. This page states what it does with your data and keys. If you find a problem that contradicts it, please report it.

## Reporting a vulnerability

Use GitHub private vulnerability reporting: on the repository, open **Security**, then **Report a vulnerability**. Please do not open a public issue for security problems. Include the version or commit, your OS and Python version, and steps to reproduce. Do not include real API keys in a report.

## API keys

- Keys you enter in Settings are stored in the operating system credential store: Windows Credential Manager, macOS Keychain, or a Secret Service compatible keyring on Linux.
- Keys are not written into project folders, exports, or the settings file. If an older `settings.json` contains keys, they are moved to the credential store and removed from the file when the store is available.
- On Linux without an unlocked Secret Service keyring, keys cannot be saved persistently. Use an environment variable (for example `GEMINI_API_KEY`) or run with `--volatile-credentials`, which keeps keys in memory for that run only.
- Environment-variable keys are read by the server process and are not copied to disk by AI Canvas.

## What leaves your device

Nothing is sent anywhere unless you connect and use a provider, and then only what that action needs:

- **Generation and prompt writing.** The prompt, chosen settings and any selected reference media (images, crops, extracted frames) go to the provider you chose (for example VidLab, Gemini, OpenAI, Replicate, Hugging Face, Recraft). Your key is sent to that provider as its API credential. Providers apply their own data policies.
- **Video and image links.** If you paste a link, the server fetches it, and public video pages are fetched with `yt-dlp`.
- **Model downloads.** Optional learned maps download weights from Hugging Face on first use. Dependencies install from PyPI during setup.
- **3D viewer.** Opening a 3D model loads the `model-viewer` script from cdn.jsdelivr.net once. Nothing about your project is sent.
- **Local services.** ComfyUI and any local endpoints you configure are contacted on your machine.
- **MCP servers.** If you add MCP servers, requests go to those servers.

Demo mode (`--mock-ai`) makes no provider calls. AI Canvas has no accounts, no analytics and no telemetry of its own.

## Local server

- The server binds to loopback only (`127.0.0.1`, `localhost` or `::1`). It refuses to start on any other address.
- It checks the `Host` and `Origin` headers on requests and rejects ones that do not match the local page, which guards against DNS rebinding and cross-site requests from other web pages.
- There is no authentication, because it is meant for a single local user. Anyone who can already run code as you, or reach the loopback port (for example on a shared machine), can use it. Do not expose the port to a network, forward it, or put it behind a reverse proxy.
- Custom API endpoints must use HTTPS unless they point at this device.

## Files and projects

Projects are ordinary folders in your Documents directory by default. Anyone with access to your user account can read them. AI Canvas does not encrypt project data. Exported packages contain your prompts and crops; review them before sharing.

## Threat model

In scope:

- A malicious web page in your browser trying to read or change your local projects or keys through the local server.
- Keys leaking into project files, exports, logs or the git checkout.
- Accidental exposure of the server on a network.

Out of scope:

- An attacker who already controls your user account or machine.
- The security of third-party providers, ComfyUI, MCP servers or model weights you choose to use. Treat workflows, custom nodes and servers from others as untrusted code.
- Content you import. Downloaded media is subject to its source's terms and is processed locally with FFmpeg, Pillow and OpenCV; keep dependencies updated by re-running `python setup.py` after `git pull`.

## Supported versions

Security fixes go to the latest release.
