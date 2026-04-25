#!/bin/bash
# Wrapper to ensure Python with OpenCV is found
export PYTHONPATH="/home/z/.venv/lib/python3.12/site-packages:$PYTHONPATH"
exec /home/z/.venv/bin/python3 "$@"
