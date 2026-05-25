FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY simulator.py .

# grbl TCP protocol + REST/WebSocket API
EXPOSE 23 8080

CMD ["python3", "-u", "simulator.py"]
