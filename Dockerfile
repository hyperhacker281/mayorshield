# Strážce starosty (Team Gama): Facebook monitoring, masking, insights, accounts, evidence, Apify scrapers.
FROM python:3.12-slim
WORKDIR /app
# DejaVu: Czech letters in the PDF proof files
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY pyproject.toml ./
COPY src ./src
COPY data/synthetic ./data/synthetic
RUN pip install --no-cache-dir "fastapi>=0.115" "uvicorn[standard]>=0.30" "sqlalchemy>=2.0" "pydantic>=2.6" "argon2-cffi>=23.1" "pyjwt>=2.8" \
    "python-multipart>=0.0.9" "apscheduler>=3.10,<4" "httpx>=0.27" "anthropic>=1.0" "cryptography>=42" psycopg2-binary==2.9.13 fpdf2==2.9.0
ENV PYTHONPATH=/app/src
# same look as MayorDesk (Team Ypsilon palette)
COPY theme.css /tmp/theme.css
RUN cat /tmp/theme.css >> /app/src/civshield/web/app.css
# the browser extension, offered for download in the app (Settings → Browser extension)
COPY extension /tmp/extension
RUN cd /tmp/extension && python -m zipfile -c /app/src/civshield/web/strazce-extension.zip . && rm -rf /tmp/extension
COPY start.py ./
ENV CIVSHIELD_SCHEDULER=1 CIVSHIELD_MASK_NAMES=1
EXPOSE 8100
CMD ["python", "start.py"]
