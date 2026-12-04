#!/usr/bin/env bash
# CrossCheck AI: запуск всего прототипа одной командой.
#   ./run.sh          — бэкенд Django (:8000), слежение за projects/ и сайт Next.js (:3000)
#   ./run.sh --reset  — пересоздать демо-данные перед запуском
# Остановка — Ctrl+C.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

command -v node >/dev/null || { echo "Нужен Node.js 18+ (например: brew install node)"; exit 1; }
command -v dwg2dxf >/dev/null || echo "⚠ Нет конвертера DWG → DXF: файлы .dwg не откроются. Установите: brew install libredwg"

# --- бэкенд
if [ ! -x backend/.venv/bin/python ] || [ backend/requirements.txt -nt backend/.venv/pyvenv.cfg ]; then
  echo "▸ Создаю окружение Python и ставлю зависимости…"
  [ -x backend/.venv/bin/python ] || python3 -m venv backend/.venv
  backend/.venv/bin/pip install -q --upgrade pip
  backend/.venv/bin/pip install -q -r backend/requirements.txt
  touch backend/.venv/pyvenv.cfg
fi
PY="$ROOT/backend/.venv/bin/python"
(cd backend && "$PY" manage.py migrate -v 0)
if [ "${1:-}" = "--reset" ]; then
  (cd backend && "$PY" manage.py seed_demo --reset)
elif ! (cd backend && "$PY" manage.py shell -c "from checks.models import Organization; import sys; sys.exit(0 if Organization.objects.exists() else 1)") 2>/dev/null; then
  echo "▸ Заполняю демо-данные…"
  (cd backend && "$PY" manage.py seed_demo)
fi

# --- фронтенд
# ставим зависимости, если их нет или package.json новее установленных (появились three, leaflet, turf и т.п.)
if [ ! -d frontend/node_modules ] || [ frontend/package.json -nt frontend/node_modules/.package-lock.json ]; then
  echo "▸ Ставлю зависимости фронтенда…"
  (cd frontend && npm install --no-audit --no-fund)
fi

pids=()
cleanup() { echo; echo "▸ Останавливаю…"; kill "${pids[@]}" 2>/dev/null || true; wait 2>/dev/null || true; }
trap cleanup INT TERM EXIT

(cd backend && exec "$PY" manage.py runserver 127.0.0.1:8000 --noreload) & pids+=($!)
(cd backend && exec "$PY" -u manage.py watch_projects) & pids+=($!)
(cd frontend && exec npm run dev -- --port 3000) & pids+=($!)

echo
echo "  Сайт:     http://localhost:3000  (лендинг; вход — /login, дашборд — /dashboard)"
echo "  API:      http://localhost:8000/api/dashboard"
echo "  Папка:    $ROOT/projects   (сохраните сюда DXF — проверка запустится сама)"
echo "  Карта:    http://localhost:3000/map   (нужен интернет: подложка и контуры зданий OpenStreetMap)"
echo "  Демо:     backend/.venv/bin/python backend/manage.py make_demo [--fixed]"
echo
wait
