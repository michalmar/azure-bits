FROM python:3.13-slim

ARG PIP_INDEX_URL
ENV PYTHONNOUSERSITE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY agent.py release_check.py ./
EXPOSE 8088
CMD ["python", "agent.py"]
