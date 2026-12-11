# Orbit Watch website (static site + CelesTrak proxy). No pip packages needed.
FROM python:3.12-slim
WORKDIR /app
COPY web/ web/
ENV HOST=0.0.0.0 PORT=8000
EXPOSE 8000
CMD ["python", "web/server.py"]
