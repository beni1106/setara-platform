# SETARA Platform

Human-AI Collaboration Platform for Deaf and Hearing
Barista Communication.

## Project Architecture

SETARA uses a hybrid architecture:

- Frontend: Next.js + React + TypeScript
- AI Runtime: Node.js + Vercel AI SDK
- Core Backend: Rust + Axum
- Database: PostgreSQL
- Infrastructure: Docker + Docker Compose
- CI/CD: GitHub Actions

## Repository Structure

apps/
  web/        Next.js frontend
  core-api/   Rust backend

contracts/    API contracts
docs/         Architecture documentation
infrastructure/
  docker/     Docker configurations
  scripts/    Development scripts
.github/
  workflows/  GitHub Actions

## Requirements

- Node.js 24
- npm
- Rust and Cargo
- Docker Engine
- Docker Compose

## Development Setup

### 1. Clone repository

git clone https://github.com/beni1106/setara-platform.git

cd setara-platform

### 2. Prepare environment

cp .env.example .env

Edit .env and configure your local password.

### 3. Start PostgreSQL

sudo docker compose \
  -f infrastructure/docker/compose.yaml up -d

### 4. Seed development data

sudo docker compose \
  -f infrastructure/docker/compose.yaml exec -T postgres \
  psql -U setara_admin -d setara_dev \
  < infrastructure/docker/seeds/dev_users.sql

sudo docker compose \
  -f infrastructure/docker/compose.yaml exec -T postgres \
  psql -U setara_admin -d setara_dev \
  < infrastructure/docker/seeds/dev_products.sql

### 5. Start Core API

cd apps/core-api

cargo run

### 6. Start Frontend

Open another terminal:

cd apps/web

npm ci

npm run dev

## Development URLs

Frontend:
http://localhost:3000

Core API:
http://127.0.0.1:8080

Health:
http://127.0.0.1:8080/health

Readiness:
http://127.0.0.1:8080/ready

OpenAPI:
http://127.0.0.1:8080/api-docs/openapi.json

## Contribution

See CONTRIBUTING.md.

## Project Team

- Repan: DevOps & System Architect
- Reza: Backend Engineer
- Nopal: AI Agent Engineer
- Esak: Frontend Engineer
