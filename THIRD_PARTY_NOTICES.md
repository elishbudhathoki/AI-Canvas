# Third-party components

AI Canvas is built on the work of many open-source projects. Thank you to their authors and maintainers.

AI Canvas source is Apache-2.0. The components below are installed from their upstream package registries (PyPI), bundled as minified files in `prototype/vendor/`, or loaded on demand, and each keeps its own license. This repository does not include model weights or a copy of ComfyUI.

## Bundled in this repository (front end)

| Component | Used for | License |
| --- | --- | --- |
| [React Flow / xyflow](https://github.com/xyflow/xyflow) (`@xyflow/react 12.12.1`) | Node editor (`prototype/vendor/xyflow.bundle.js`, `xyflow.css`) | MIT |
| [React](https://github.com/facebook/react) (`18.3.1`) | UI runtime inside the node editor bundle | MIT |
| [Fabric.js](https://github.com/fabricjs/fabric.js) (`5.3.0`) | Image editor canvas (`prototype/vendor/fabric.min.js`) | MIT |

## Loaded on demand

| Component | Used for | License |
| --- | --- | --- |
| [model-viewer](https://github.com/google/model-viewer) (`@google/model-viewer 3.5.0`) | 3D model preview, loaded from jsDelivr only when you open a 3D model | Apache-2.0 |

## Python packages (installed by `setup.py`)

| Component | Used for | License |
| --- | --- | --- |
| [Python](https://www.python.org/) | Runtime and the standard-library HTTP server | PSF License |
| [Pillow](https://github.com/python-pillow/Pillow) | Image decoding, crops and thumbnails | MIT-CMU (HPND) |
| [NumPy](https://github.com/numpy/numpy) | Image arrays | BSD-3-Clause |
| [OpenCV](https://github.com/opencv/opencv) (`opencv-python-headless`) | Canny edges and image processing | Apache-2.0 |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Importing public video pages | Unlicense |
| [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) | Ships an FFmpeg binary for frame extraction and video export | BSD-2-Clause (wrapper) |
| [FFmpeg](https://ffmpeg.org/) | Video decoding and encoding (binary provided by imageio-ffmpeg) | LGPL/GPL, depending on the build; see imageio-ffmpeg |
| [keyring](https://github.com/jaraco/keyring) | Storing API keys in the OS credential store | MIT |
| [huggingface_hub](https://github.com/huggingface/huggingface_hub) | Hugging Face inference and model downloads | Apache-2.0 |

### Optional: learned reference maps (`setup.py --maps`)

| Component | Used for | License |
| --- | --- | --- |
| [PyTorch](https://github.com/pytorch/pytorch) | Running map models | BSD-3-Clause |
| [Transformers](https://github.com/huggingface/transformers) | Depth model | Apache-2.0 |
| [controlnet-aux](https://github.com/huggingface/controlnet_aux) | Pose, line art, HED and normal processors | Apache-2.0 |
| [Matplotlib](https://github.com/matplotlib/matplotlib) | Colour maps used by the processors | Matplotlib License (PSF-based) |
| [Depth Anything V2 Small](https://huggingface.co/depth-anything/Depth-Anything-V2-Small-hf) | Depth weights, downloaded on first use | Apache-2.0 (per model card). Larger V2 variants have different terms and are not used. |
| [lllyasviel/Annotators](https://huggingface.co/lllyasviel/Annotators) | Pose, line, HED and normal weights, downloaded on first use | Model card says `license: other`; review individual weight terms. AI Canvas does not redistribute them. |

## Works with (not included)

| Project | Notes |
| --- | --- |
| [ComfyUI](https://github.com/comfyanonymous/ComfyUI) | Optional local generation and custom maps. Installed separately by you; GPL-3.0. Workflows, custom nodes and model weights may carry their own terms. |
| [Model Context Protocol](https://modelcontextprotocol.io/) | Optional MCP servers you add yourself. |

Hosted providers (VidLab, Google Gemini, OpenAI, Anthropic Claude, Replicate, Hugging Face, Recraft) are third-party services used with your own keys under their own terms. Names are used only to identify compatibility.

This list summarises upstream licenses for convenience; the license files shipped with each package are authoritative.
