# Smart Weekly Budget Planner

---

**Table of Contents**
1. [Project Overview](#project-overview)
2. [Project Structure](#project-structure)
3. [Database Description](#database-description)
4. [Application Description](#application-description)
5. [ML Architecture](#ml-architecture)
6. [Model Characteristics](#model-characteristics)
7. [Training And Retraining Workflow](#training-and-retraining-workflow)
8. [Forecast Generation Workflow](#forecast-generation-workflow)
9. [Sample Data](#sample-data)
10. [How to Run the Project](#how-to-run-the-project)
11. [Technologies](#technologies)

---

## Project Overview

This project is a full-stack personal budget planning application built with Django and React. It lets a user import transaction history, train personal forecasting models, generate budget plans for different planning horizons, and review forecast metrics and spending insights.

The current product flow is:
1. Register or log in
2. Import CSV/JSON transactions or sync Monobank data
3. Trigger background retraining of personal ML models
4. Wait until the model for the selected planning period is ready
5. Generate a forecast for `week` or `month`
6. Review allocation recommendations, model metrics, trends, and transaction activity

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
|   |   |-- ml_service.py                    # ML training, artifacts, evaluation, retraining
|   |   |-- models.py                        # Transactions, forecasts, per-period model state
|   |   |-- serializers.py                   # DRF serializers
|   |   |-- services.py                      # Imports, bank sync, forecast assembly
|   |   |-- urls.py                          # App-level API routes
|   |   `-- views.py                         # API views
|   |-- media/
|   |   `-- ml_models/                       # Saved user-specific model artifacts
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
```

---

## Database Description

The backend uses SQLite for local development and stores the following core entities:

- **Transaction**
  - Stores imported manual or bank-synced rows
  - Includes `booked_at`, `amount`, `merchant`, `category`, `notes`, and raw payload metadata
  - Supports both income and spending transactions

- **ForecastRun**
  - Stores each generated planning result
  - Includes planning period, horizon, remaining balance, summary text, forecast table, and forecast metrics

- **UserForecastModel**
  - Stores one personal ML model state per user and per planning period
  - Current periods: `week` and `month`
  - Includes model status, algorithm version, artifact path, evaluation metrics, retraining timestamps, and last error

Relationships:

- One user -> many `Transaction`
- One user -> many `ForecastRun`
- One user -> two `UserForecastModel` rows in normal operation:
  - one for `week`
  - one for `month`

---

## Application Description

The system is split into a Django REST API backend and a React dashboard frontend.

- **Authentication**
  - Token-based registration, login, logout, and profile endpoints

- **Transaction ingestion**
  - CSV and JSON upload
  - Monobank account lookup and statement import
  - Category inference when uploaded rows do not include a category

- **Budget planning**
  - Remaining-balance based planning for week-end and month-end horizons
  - Category-level recommendations and daily cap guidance
  - Buffer reservation for unexpected expenses

- **Insights and activity review**
  - Spend trends and category breakdowns
  - Transaction history browsing with filters
  - Holdout metrics for the active forecasting model

- **Model observability**
  - Current model status in the UI
  - Approximate training countdown while the model is updating
  - Holdout metrics such as `MAE`, `MSE`, `RMSE`, and period-aggregated `MAPE`

---

## ML Architecture

The forecasting pipeline is implemented in [backend/planner/ml_service.py](backend/planner/ml_service.py).

### 1. Two Separate Models Per User

Each user has two separate personal models:

- `week`
  - optimized for week-end planning behavior
  - captures day-of-week and weekend seasonality

- `month`
  - optimized for month-end planning behavior
  - captures day-of-month, start-of-month, and end-of-month seasonality

This separation is intentional because weekly and monthly budgeting patterns are different. A single shared model tends to mix incompatible seasonal signals.

### 2. Training Data Source

The ML pipeline trains only on expense transactions:

- transactions are filtered with `amount < 0`
- income rows are stored in the system and visible in the product
- income does not currently affect the forecasting model

### 3. Lookback Policy

`LOOKBACK_DAYS` is now `None`, which means the training pipeline uses the full available expense history for the user.

This behavior gives the model access to:

- long seasonal patterns
- sparse categories with infrequent purchases
- month-start and month-end signals across many months

Tradeoff:

- training can take longer as history grows
- very old behavior may influence forecasts even if the user’s habits changed recently

### 4. Aggregation Strategy

The raw transaction table is converted into daily category spend series:

- all spending for a category on the same day is summed
- empty days are preserved as `0.0`
- the model predicts category totals day by day

### 5. Artifact Storage

Each trained model is persisted as a JSON artifact in:

```text
backend/media/ml_models/
```

Artifacts are stored separately per user and planning period, for example:

- `user_5_week_forecast_model.json`
- `user_5_month_forecast_model.json`

---

## Model Characteristics

### Shared Base

Both personal models use:

- algorithm: `xgboost_v1`
- estimator: `XGBRegressor`
- objective: `reg:squarederror`
- chronological holdout evaluation

### Week Model Features

The `week` model focuses on weekly seasonality and uses features such as:

- `lag1`
- `lag7`
- `roll3`
- `roll7`
- normalized weekday
- weekend flag

This model is best for spending patterns such as:

- workday commuting
- weekday groceries
- weekend dining or entertainment spikes

### Month Model Features

The `month` model focuses on monthly seasonality and uses features such as:

- `lag1`
- `lag7`
- `roll3`
- `roll7`
- normalized day of month
- normalized distance to month end
- `is_month_start`
- `is_month_end`

This model is best for spending patterns such as:

- rent near the start of the month
- utilities in the middle of the month
- month-end subscriptions or discretionary compression

### Small-Data Fallback

If a category does not have enough usable samples, the service falls back to a simple `moving_average` strategy instead of forcing XGBoost to fit low-signal data.

### Evaluation Metrics

The stored evaluation payload currently includes:

- `mae`
- `mse`
- `rmse`
- `mape`

`MAPE` is computed after aggregating the holdout period by the planning horizon:
- `week` model -> ISO week totals
- `month` model -> calendar month totals
- `train_days`
- `test_days`
- `sample_days`
- `actual_total`
- `predicted_total`

Evaluation uses a chronological `80/20` holdout split:

- first 80% of days -> training set
- last 20% of days -> test set

---

## Training And Retraining Workflow

This is the most important part of the current system behavior.

### Initial State

When the user has no expense history:

- both per-period model states are `uninitialized`
- forecast generation is blocked

### After Upload Or Bank Sync

When the user uploads new transactions or syncs Monobank:

1. The data is saved into `Transaction`
2. The backend recalculates a `data_signature`
3. `mark_user_model_for_retraining(...)` runs
4. Both models are handled independently:
   - `week` model
   - `month` model
5. Each model gets scheduled for background retraining

Important detail:

- week and month do not share one artifact
- one model may be `ready` while the other is still `training`

### Background Training

Training runs in a Python background thread per `(user_id, planning_period)` pair.

The system prevents duplicate trainers for the same user-period pair by keeping an active trainer registry in memory.

### State Transitions

Typical state flow:

```text
uninitialized -> training -> ready
ready -> training -> ready
failed -> pending -> training -> ready
```

Current behavior:

- `pending` is treated as a transient queue state
- if the backend sees `pending`, it upgrades it to background `training`
- if the backend sees `failed` and history exists, it automatically starts a rebuild

### Frontend Behavior While Training

The frontend now:

- reads `model_states.week` and `model_states.month` separately
- uses the model state that matches the currently selected planning period
- blocks `Generate forecast` while that selected model is `pending` or `training`
- polls `/overview/` every few seconds while the selected model is updating
- shows an approximate time remaining counter near `Model status`

---

## Forecast Generation Workflow

When the user clicks `Generate forecast`:

1. The selected planning period is resolved from the form:
   - `week`
   - `month`
2. The backend loads the model state for that same planning period
3. One of the following happens:

- if the model is `ready` and up to date
  - the artifact is loaded
  - category projections are generated
  - a `ForecastRun` is created

- if the model is `training`
  - forecast generation is blocked
  - the API returns a message that retraining is still in progress

- if the model is `pending`
  - background training is started
  - forecast generation is blocked

- if the model is `failed`
  - background rebuilding is started automatically
  - forecast generation is blocked

- if the model is `ready` but the data signature is outdated
  - retraining starts automatically
  - forecast generation is blocked until it finishes

This guarantees that the user does not get a forecast from stale data for the chosen period.

### Budget Assembly After Projection

Once ML projection succeeds:

1. Category totals are predicted
2. Total projected spending is compared to remaining balance
3. The planner rebalances flexible vs essential categories
4. A buffer is reserved
5. A `ForecastRun` row is persisted

---

## Sample Data

The repository includes multiple import samples in the `samples/` directory.

Main sample:

- `samples/sample-transactions.csv`
  - covers `2024-01-01` through `2026-04-03`
  - contains `1,723` importable rows across `824` calendar days
  - includes both income and expense rows
  - includes `476` days with 2 or more transactions
  - preserves `175` empty days as natural date gaps

CSV columns:

- `date`
- `merchant`
- `amount`
- `category`
- `notes`

Import notes:

- negative amounts represent spending
- positive amounts represent income
- empty days are represented by missing dates rather than zero-value placeholder rows

---

## How to Run the Project

### 1. Prerequisites

- Python 3.11+
- Node.js 18+
- npm

### 2. Installation

2.1. Go to the project root:

```bash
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

Create `backend/.env` from `backend/.env.example` if needed:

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

Optional: reset all local database rows while keeping the schema:

```bash
python manage.py flush --no-input
```

Optional: remove saved local ML artifacts for a full local reset:

Windows PowerShell:

```powershell
Remove-Item backend\media\ml_models\*.json
```

macOS/Linux:

```bash
rm backend/media/ml_models/*.json
```

2.3. Frontend setup:

```bash
cd ../frontend
npm install
```

Create `frontend/.env` from `frontend/.env.example` if needed:

```env
VITE_API_BASE_URL=http://127.0.0.1:8000/api
```

### 3. Running the Application

Start the backend:

```bash
cd backend
python manage.py runserver
```

Backend:

```text
http://127.0.0.1:8000/
```

API:

```text
http://127.0.0.1:8000/api/
```

Start the frontend in another terminal:

```bash
cd frontend
npm run dev
```

Frontend:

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

---
