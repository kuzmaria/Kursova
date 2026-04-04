# Smart Weekly Budget Planner

---

**Table of Contents**
1. [Project Overview](#project-overview)
2. [Project Structure](#project-structure)
3. [Database Description](#database-description)
4. [Application Description](#application-description)
5. [Machine Learning Forecasting](#machine-learning-forecasting)
6. [Sample Data](#sample-data)
7. [How to Run the Project](#how-to-run-the-project)
8. [Technologies](#technologies)

---

## Project Overview

This project is a full-stack personal budget planning application built with Django and React. It helps a user import historical transactions, evaluate spending behavior, generate a short-term budget plan, and ask follow-up advisor questions against the latest forecast.

The main workflow is:
1. Register or log in
2. Import CSV/JSON transactions or sync Monobank data
3. Train a personal forecasting model on spending history
4. Generate a forecast for the remaining week or month
5. Review category allocations, evaluation metrics, and advisor guidance

---

## Project Structure

```text
ai-budget-optimizer/
|-- backend/
|   |-- config/                              # Django project configuration
|   |   |-- settings.py                      # App settings, DB, auth, CORS, media
|   |   |-- urls.py                          # Root API routes
|   |   |-- asgi.py                          # ASGI entrypoint
|   |   `-- wsgi.py                          # WSGI entrypoint
|   |-- planner/                             # Main budgeting application
|   |   |-- migrations/                      # Django migrations
|   |   |-- llm_service.py                   # Advisor reply generation
|   |   |-- ml_service.py                    # XGBoost training, artifacts, evaluation
|   |   |-- models.py                        # Transactions, forecasts, model state
|   |   |-- serializers.py                   # DRF serializers
|   |   |-- services.py                      # Imports, bank sync, forecast assembly
|   |   |-- urls.py                          # App-level API routes
|   |   `-- views.py                         # API views
|   |-- media/
|   |   `-- ml_models/                       # Saved personal forecast artifacts
|   |-- manage.py                            # Django management entrypoint
|   |-- requirements.txt                     # Python dependencies
|   `-- db.sqlite3                           # Local SQLite database
|-- frontend/
|   |-- public/                              # Static public assets
|   |-- src/
|   |   |-- api.ts                           # Frontend API client and DTOs
|   |   |-- App.tsx                          # Main React application
|   |   |-- main.tsx                         # Frontend entrypoint
|   |   `-- styles.css                       # UI styling
|   |-- index.html                           # Vite HTML entry
|   |-- package.json                         # Frontend dependencies and scripts
|   `-- vite.config.ts                       # Vite configuration
|-- samples/
|   |-- sample-transactions.csv              # Main 2+ year importable sample dataset
|   |-- sample-transactions-week.csv         # Small weekly sample
|   |-- sample-transactions-month.csv        # Small monthly sample
|   |-- sample-transactions-minimal.csv      # Minimal import sample
|   `-- sample-transactions-iso.csv          # ISO date format sample
|-- README.md
`-- README_example.md
```

---

## Database Description

The backend uses SQLite for local development and stores the following core entities:

- **Transaction**
  - Stores imported manual or bank-synced transactions
  - Includes `booked_at`, `amount`, `merchant`, `category`, `notes`, and raw payload metadata
  - Supports both negative spending rows and positive income rows

- **ForecastRun**
  - Stores each generated budget plan
  - Includes planning period, horizon, remaining balance, summary text, forecast table, and evaluation metrics

- **UserForecastModel**
  - Stores the training state of the personal ML model per user
  - Includes algorithm version, artifact path, retraining state, and evaluation payload

Relationships:

- One user -> many `Transaction`
- One user -> many `ForecastRun`
- One user -> one `UserForecastModel`

---

## Application Description

The application is split into a Django REST API backend and a React dashboard frontend.

- **Authentication**
  - Token-based registration, login, logout, and profile endpoints

- **Transaction ingestion**
  - CSV and JSON upload support
  - Monobank account lookup and statement import
  - Category inference when the uploaded row does not specify one

- **Budget planning**
  - Remaining-balance based planning for week or month horizons
  - Category-level spending caps and daily budget guidance
  - Buffer reservation for unexpected expenses

- **Advisor flow**
  - Follow-up answers generated against the latest forecast context

- **Overview and activity**
  - Dashboard summaries, spend breakdowns, trend charts, and recent transaction filtering

---

## Machine Learning Forecasting

The personal forecasting pipeline is implemented in [backend/planner/ml_service.py](backend/planner/ml_service.py).

- The model algorithm is `xgboost_v1`
- Training uses daily category spend history built from expense transactions only
- Prediction is category-based and then aggregated into a total budget projection
- Evaluation uses a chronological 80/20 holdout split
- Stored evaluation metrics include:
  - `mae`
  - `mse`
  - `rmse`
  - `wape`

If the saved artifact uses an older evaluation format or older model version, the system retrains it automatically on the next forecast request.

---

## Sample Data

The repository includes multiple import samples in the `samples/` directory.

Main sample:

- `samples/sample-transactions.csv`
  - Covers `2024-01-01` through `2026-04-03`
  - Contains `1,723` importable rows across `824` calendar days
  - Includes both income and expense rows
  - Uses multiple categories such as groceries, transport, dining, housing, utilities, health, subscriptions, leisure, salary, and freelance income
  - Includes multiple transactions on many active days, with `476` days containing 2 or more transactions
  - Preserves `175` empty days naturally by leaving gaps in the timeline with no transaction rows

CSV columns:

- `date`
- `merchant`
- `amount`
- `category`
- `notes`

Import notes:

- Negative amounts represent spending
- Positive amounts represent income
- Empty days are represented by missing dates rather than zero-value placeholder rows

---

## How to Run the Project

### 1. Prerequisites

- Python 3.11+
- Node.js 18+
- npm

### 2. Installation

2.1. Clone the repository:

```bash
git clone <your-repository-url>
cd ai-budget-optimizer
```

2.2. Backend setup:

```bash
cd backend
python -m venv venv
```

Activate the virtual environment.

Windows:

```bash
venv\Scripts\activate
```

macOS/Linux:

```bash
source venv/bin/activate
```

Install backend dependencies:

```bash
pip install -r requirements.txt
```

Optional backend environment file:

Create `backend/.env` based on `backend/.env.example`.

Available variables:

```env
DJANGO_SECRET_KEY=replace-me
DJANGO_DEBUG=true
DJANGO_ALLOWED_HOSTS=127.0.0.1,localhost,testserver
CORS_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
APP_TIME_ZONE=Europe/Kyiv
PRIVATBANK_TRANSACTIONS_URL=
```

Apply migrations:

```bash
python manage.py migrate
```

2.3. Frontend setup:

```bash
cd ../frontend
npm install
```

Optional frontend environment file:

Create `frontend/.env` based on `frontend/.env.example`.

```env
VITE_API_BASE_URL=http://127.0.0.1:8000/api
```

### 3. Running the Application

Start the backend:

```bash
cd backend
python manage.py runserver
```

Backend base URL:

```text
http://127.0.0.1:8000/
```

API base URL:

```text
http://127.0.0.1:8000/api/
```

Start the frontend in a separate terminal:

```bash
cd frontend
npm run dev
```

Frontend URL:

```text
http://127.0.0.1:5173/
```

---

## Technologies

- **Python**
- **Django**
- **Django REST Framework**
- **SQLite**
- **XGBoost**
- **scikit-learn**
- **React**
- **TypeScript**
- **Vite**
- **Recharts**
- **Motion**

---
