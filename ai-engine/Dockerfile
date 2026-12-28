# DeepGuard AI Engine (FastAPI + PyTorch + XGBoost)
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    MODEL_PATH=/app/saved_models

WORKDIR /app

# CPU-only PyTorch first: the default Linux wheel pulls ~3 GB of CUDA libraries the engine never uses.
ARG TORCH_INDEX_URL=https://download.pytorch.org/whl/cpu
COPY requirements.txt .
RUN pip install --index-url "${TORCH_INDEX_URL}" "torch>=2.2" \
 && pip install -r requirements.txt

COPY main.py features.py drift.py ./
# Training results (metrics, figures). The model files themselves are mounted by docker-compose
# (./ai-engine/saved_models), so new models need no rebuild.
COPY saved_models ./saved_models

EXPOSE 8000
HEALTHCHECK --interval=20s --timeout=5s --start-period=60s --retries=5 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health',timeout=4).status==200 else 1)"
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
