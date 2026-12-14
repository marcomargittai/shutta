#!/bin/sh
# Installs SAM Audio (Isolate this sound) in its own Python, apart from the other sound tools: <appData>/Film Board/sam-env.
# On a Mac: decord (a video reader with no Apple Silicon build) is left out, and the Hugging Face libraries are kept
# at the versions SAM Audio was written for. electron/isolate.py stands in for xformers' Nvidia-only attention.
set -e
cd "$HOME/Library/Application Support/Film Board"
uv venv --python 3.12 sam-env
over=$(mktemp)
echo 'decord ; sys_platform == "never"' > "$over"
uv pip install --python sam-env/bin/python --override "$over" "sam_audio @ git+https://github.com/facebookresearch/sam-audio" "huggingface_hub<1.0" "transformers>=4.54,<5"
rm -f "$over"
