# Smart Weekly Budget Planner

Full-stack MVP for a smart budget planner that helps a user make it to payday using historical spending data.

## Stack

- React + TypeScript frontend
- Django + Django REST Framework backend
- SQLite database for local development
- AI-style forecast/advisor service in Python based on historical transaction behavior
- File import plus bank connectors for Monobank and PrivatBank

## Features

- User registration and login with token auth
- Upload historical spending from CSV or JSON
- Sync transactions from Monobank API
- Sync transactions from PrivatBank through a configurable transaction endpoint
- Enter remaining balance for the week or month, optionally with a payday override
- Generate a forecast table with recommended category spending caps
- Ask the advisor follow-up questions against the latest forecast

## Project structure

- `backend/` Django API and forecasting engine
- `frontend/` React dashboard
- `samples/sample-transactions.csv` sample import file

## Run locally

### Backend

1. `cd backend`
2. `python -m pip install --user -r requirements.txt`
3. `python manage.py migrate`
4. `python manage.py runserver`

### Frontend

1. `cd frontend`
2. `npm install`
3. `npm run dev`

The frontend expects the API at `http://127.0.0.1:8000/api` by default. Override it in `frontend/.env`.

## Environment

- `backend/.env.example` contains backend settings and the optional `PRIVATBANK_TRANSACTIONS_URL`
- `frontend/.env.example` contains the frontend API base URL

## Import formats

CSV/JSON rows should contain values like:

- `date` or `booked_at`
- `amount`
- `merchant` or `description`
- `category` optional
- `notes` optional

Negative amounts are normalized to spending values automatically.

## Bank sync notes

- Monobank sync uses a personal API token and reads account info plus statements.
- PrivatBank sync is implemented as a configurable adapter because transaction endpoints differ by enabled product/API setup. Set `PRIVATBANK_TRANSACTIONS_URL` or pass `endpoint_url` from the UI.
